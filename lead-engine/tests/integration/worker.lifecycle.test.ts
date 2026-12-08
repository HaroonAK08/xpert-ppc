import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoQueue, QueueJob, ensureJobIndexes } from '../../src/modules/queue';
import { registerHandlers } from '../../src/worker';

let memory: MongoMemoryServer;

const started: MongoQueue[] = [];
/** Deferreds a test is holding open, released in afterEach so nothing leaks. */
const toRelease: Array<() => void> = [];

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

function deferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((innerResolve) => {
    resolve = innerResolve;
  });
  return { promise, resolve };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeQueue(options: ConstructorParameters<typeof MongoQueue>[0] = {}): MongoQueue {
  const queue = new MongoQueue({ tickMs: 5, batchSize: 10, drainTimeoutMs: 5_000, ...options });
  started.push(queue);
  return queue;
}

beforeAll(async () => {
  memory = await MongoMemoryServer.create();
  await mongoose.connect(memory.getUri(), { dbName: 'lead_engine_worker_test' });
  await ensureJobIndexes();
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await memory.stop();
});

beforeEach(async () => {
  await QueueJob.collection.deleteMany({});
});

afterEach(async () => {
  for (const release of toRelease.splice(0)) release();
  await Promise.all(started.splice(0).map((queue) => queue.stop()));
});

describe('worker lifecycle — graceful shutdown', () => {
  /**
   * The point of a graceful stop: a job that is halfway through must not be
   * left half-done by a deploy. `stop()` has to outlive the handler, not the
   * other way round.
   */
  it('stop() waits for an in-flight handler to finish', async () => {
    const queue = makeQueue();
    const handlerStarted = deferred();
    const release = deferred();
    toRelease.push(() => release.resolve());

    let handlerFinished = false;
    let stopResolved = false;

    queue.process('dispatch_event', async () => {
      handlerStarted.resolve();
      await release.promise;
      handlerFinished = true;
    });

    await queue.start();
    const id = await queue.enqueue('dispatch_event', { eventId: 'evt-slow' });
    await handlerStarted.promise;

    const stopping = queue.stop().then(() => {
      stopResolved = true;
    });

    // Give stop() every chance to resolve early. It must not.
    await sleep(80);
    expect(handlerFinished).toBe(false);
    expect(stopResolved).toBe(false);

    release.resolve();
    await stopping;

    expect(handlerFinished).toBe(true);
    expect(stopResolved).toBe(true);

    // And the completion was written before shutdown finished.
    const stored = await QueueJob.findById(new Types.ObjectId(id)).exec();
    expect(stored?.status).toBe('completed');
    expect(stored?.completedAt).toBeInstanceOf(Date);
  });

  it('stop() is idempotent and safe on a queue that was never started', async () => {
    const queue = makeQueue();
    await expect(queue.stop()).resolves.toBeUndefined();

    await queue.start();
    await queue.stop();
    await expect(queue.stop()).resolves.toBeUndefined();
  });

  it('stops polling: nothing enqueued after stop() is claimed', async () => {
    const queue = makeQueue();
    let handled = 0;
    queue.process('dispatch_event', async () => {
      handled += 1;
    });

    await queue.start();
    await queue.enqueue('dispatch_event', { eventId: 'evt-before' });
    await sleep(120);
    expect(handled).toBe(1);

    await queue.stop();
    await queue.enqueue('dispatch_event', { eventId: 'evt-after' });
    await sleep(120);

    expect(handled).toBe(1);
    await expect(QueueJob.countDocuments({ status: 'pending' })).resolves.toBe(1);
  });

  /**
   * A handler that hangs must not hang the shutdown. The job is abandoned
   * mid-flight, which is exactly what the lease is for: it lapses and another
   * worker takes it.
   */
  it('abandons a handler that outlasts the drain timeout, leaving the job re-claimable', async () => {
    const queue = makeQueue({ drainTimeoutMs: 100, leaseMs: 150 });
    const handlerStarted = deferred();
    const release = deferred();
    toRelease.push(() => release.resolve());

    queue.process('dispatch_event', async () => {
      handlerStarted.resolve();
      await release.promise;
    });

    await queue.start();
    const id = await queue.enqueue('dispatch_event', { eventId: 'evt-hung' });
    await handlerStarted.promise;

    const before = Date.now();
    await queue.stop();
    // It gave up rather than waiting forever, and it did wait for the budget.
    expect(Date.now() - before).toBeGreaterThanOrEqual(90);
    expect(Date.now() - before).toBeLessThan(3_000);

    const stored = await QueueJob.findById(new Types.ObjectId(id)).exec();
    expect(stored?.status).toBe('processing');
    expect(stored?.lockedBy).toBe(queue.workerId);

    // Once the lease lapses a fresh worker recovers it.
    await sleep(200);
    const replacement = makeQueue({ workerId: 'replacement' });
    await expect(replacement.recoverStuck()).resolves.toEqual({ released: 1, dead: 0 });
    const recovered = await QueueJob.findById(new Types.ObjectId(id)).exec();
    expect(recovered?.status).toBe('pending');
  });
});

describe('worker lifecycle — durability across a restart', () => {
  /**
   * The reason the queue is a collection and not an in-process array: a deploy
   * or a crash between enqueue and handle must not lose the work.
   */
  it('keeps jobs enqueued while stopped and runs them after a restart', async () => {
    const first = makeQueue();
    const handledByFirst: string[] = [];
    first.process('run_automation', async (job) => {
      handledByFirst.push(job.id);
    });

    await first.start();
    await first.stop();

    // "While the worker was down."
    const producer = makeQueue();
    const ids = await Promise.all([
      producer.enqueue('run_automation', { eventId: 'evt-1', ruleId: 'rule-a' }),
      producer.enqueue('run_automation', { eventId: 'evt-2', ruleId: 'rule-b' }),
      producer.enqueue('run_automation', { eventId: 'evt-3', ruleId: 'rule-c' }),
    ]);

    await sleep(80);
    expect(handledByFirst).toHaveLength(0);
    await expect(QueueJob.countDocuments({ status: 'pending' })).resolves.toBe(3);

    // A brand new process would build a brand new queue over the same rows.
    const second = makeQueue({ workerId: 'after-restart' });
    const handledBySecond: string[] = [];
    second.process('run_automation', async (job) => {
      handledBySecond.push(job.id);
    });

    await second.start();
    await second.runOnce();
    await second.stop();

    expect(handledBySecond.sort()).toEqual([...ids].sort());
    expect(handledByFirst).toHaveLength(0);
    await expect(QueueJob.countDocuments({ status: 'completed' })).resolves.toBe(3);
  });

  it('a delayed job survives a restart and is still not due early', async () => {
    const producer = makeQueue();
    const id = await producer.enqueue('sweep_sequences', {}, { delayMs: 60_000 });

    const consumer = makeQueue({ workerId: 'after-restart' });
    let handled = 0;
    consumer.process('sweep_sequences', async () => {
      handled += 1;
    });

    await expect(consumer.runOnce()).resolves.toBe(0);
    expect(handled).toBe(0);

    const stored = await QueueJob.findById(new Types.ObjectId(id)).exec();
    expect(stored?.status).toBe('pending');
    expect(stored?.runAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
  });
});

describe('worker entry point — handler seam', () => {
  /**
   * `registerHandlers` is the one thing other modules will touch in worker.ts.
   * Importing it must not boot a worker (the entry point is guarded by
   * `require.main === module`), and it must accept any JobQueue, not just the
   * Mongo one.
   */
  it('registerHandlers is importable without starting a process and takes a JobQueue', () => {
    const queue = makeQueue();
    const registered = registerHandlers(queue);
    // The automation and sequence handlers are wired in now. Asserting the exact
    // set means a handler silently disappearing from the worker — which would
    // leave events undispatched and sequences unsent, with no error anywhere —
    // fails here instead of in production.
    expect(registered).toEqual(['dispatch_event', 'sweep_sequences']);
    expect(mongoose.connection.readyState).toBe(1);
  });
});
