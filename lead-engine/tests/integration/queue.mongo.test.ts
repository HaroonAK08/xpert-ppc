import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MAX_ATTEMPTS, backoffMs, type Job } from '../../src/contracts';
import { MongoQueue, QueueJob, ensureJobIndexes } from '../../src/modules/queue';

let memory: MongoMemoryServer;

/** Queues started by a test, stopped in afterEach so no poll loop outlives it. */
const started: MongoQueue[] = [];

function makeQueue(options: ConstructorParameters<typeof MongoQueue>[0] = {}): MongoQueue {
  const queue = new MongoQueue({ tickMs: 5, batchSize: 10, drainTimeoutMs: 5_000, ...options });
  started.push(queue);
  return queue;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await sleep(10);
  }
}

beforeAll(async () => {
  memory = await MongoMemoryServer.create();
  await mongoose.connect(memory.getUri(), { dbName: 'lead_engine_queue_test' });
  // The dedupe guarantee IS the unique index; wait for it before relying on it.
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
  await Promise.all(started.splice(0).map((queue) => queue.stop()));
});

describe('MongoQueue — enqueue', () => {
  it('stores a job with the contract defaults and runs it end to end', async () => {
    const queue = makeQueue();
    const seen: Job[] = [];
    queue.process('dispatch_event', async (job) => {
      seen.push(job);
    });

    const id = await queue.enqueue('dispatch_event', { eventId: 'evt-1' });

    const stored = await QueueJob.findById(new Types.ObjectId(id)).exec();
    expect(stored?.name).toBe('dispatch_event');
    expect(stored?.payload).toEqual({ eventId: 'evt-1' });
    expect(stored?.status).toBe('pending');
    expect(stored?.attempts).toBe(0);
    expect(stored?.maxAttempts).toBe(DEFAULT_MAX_ATTEMPTS);
    expect(stored?.lockedUntil).toBeNull();
    expect(stored?.lockedBy).toBeNull();
    expect(stored?.completedAt).toBeNull();
    // Absent, not null — the sparse unique index only skips absent fields.
    expect(stored?.get('dedupeKey')).toBeUndefined();

    await expect(queue.runOnce()).resolves.toBe(1);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.id).toBe(id);
    expect(seen[0]?.payload).toEqual({ eventId: 'evt-1' });
    // Incremented at claim time, so the handler can see which try this is.
    expect(seen[0]?.attempts).toBe(1);

    const done = await QueueJob.findById(new Types.ObjectId(id)).exec();
    expect(done?.status).toBe('completed');
    expect(done?.completedAt).toBeInstanceOf(Date);
    expect(done?.lockedUntil).toBeNull();
    expect(done?.lockedBy).toBeNull();
  });

  /**
   * The sparse-null trap. A sparse unique index skips documents where the field
   * is ABSENT, not where it is null — write `dedupeKey: null` on every keyless
   * job and all twenty collide, leaving exactly one row.
   */
  it('persists all 20 jobs enqueued with no dedupeKey', async () => {
    const queue = makeQueue();

    const ids = await Promise.all(
      Array.from({ length: 20 }, (_unused, index) => queue.enqueue('dispatch_event', { eventId: `evt-${index}` })),
    );

    expect(new Set(ids).size).toBe(20);
    await expect(QueueJob.countDocuments({})).resolves.toBe(20);
    await expect(QueueJob.countDocuments({ dedupeKey: { $exists: true } })).resolves.toBe(0);
  });

  it('enqueues a repeated dedupeKey once, and both calls succeed with the same id', async () => {
    const queue = makeQueue();

    const first = await queue.enqueue('run_automation', { eventId: 'evt-9', ruleId: 'rule-1' }, {
      dedupeKey: 'automation:evt-9:rule-1',
    });
    const second = await queue.enqueue('run_automation', { eventId: 'evt-9', ruleId: 'rule-1' }, {
      dedupeKey: 'automation:evt-9:rule-1',
    });

    expect(first).toBeTruthy();
    expect(second).toBe(first);
    await expect(QueueJob.countDocuments({ dedupeKey: 'automation:evt-9:rule-1' })).resolves.toBe(1);
    await expect(QueueJob.countDocuments({})).resolves.toBe(1);
  });

  it('honours maxAttempts from the options', async () => {
    const queue = makeQueue();
    const id = await queue.enqueue('sweep_sequences', {}, { maxAttempts: 2 });
    const stored = await QueueJob.findById(new Types.ObjectId(id)).exec();
    expect(stored?.maxAttempts).toBe(2);
  });

  it('does not claim a delayed job before its runAt, and claims it after', async () => {
    const queue = makeQueue();
    let handled = 0;
    queue.process('send_sequence_step', async () => {
      handled += 1;
    });

    const before = Date.now();
    const id = await queue.enqueue('send_sequence_step', { enrollmentId: 'enr-1', stepIndex: 0 }, {
      delayMs: 60_000,
    });

    const stored = await QueueJob.findById(new Types.ObjectId(id)).exec();
    expect(stored?.runAt.getTime()).toBeGreaterThanOrEqual(before + 60_000);

    await expect(queue.runOnce()).resolves.toBe(0);
    expect(handled).toBe(0);
    await expect(QueueJob.countDocuments({ status: 'pending' })).resolves.toBe(1);

    // Time passes.
    await QueueJob.collection.updateOne({ _id: new Types.ObjectId(id) }, { $set: { runAt: new Date() } });
    await expect(queue.runOnce()).resolves.toBe(1);
    expect(handled).toBe(1);
  });
});

describe('MongoQueue — concurrency', () => {
  /**
   * The headline guarantee. Two queues polling the same collection at the same
   * cadence: every job must be handled exactly once. A find-then-update claim
   * would fail this, and in production that is a duplicate email.
   */
  it('processes every job exactly once when two queues run in parallel', async () => {
    const total = 40;
    const handledBy = new Map<string, string[]>();

    const producer = makeQueue();
    const ids = await Promise.all(
      Array.from({ length: total }, (_unused, index) => producer.enqueue('dispatch_event', { eventId: `evt-${index}` })),
    );
    expect(new Set(ids).size).toBe(total);

    function consumer(label: string): MongoQueue {
      const queue = makeQueue({ workerId: label, tickMs: 2, batchSize: 7 });
      queue.process('dispatch_event', async (job) => {
        const handlers = handledBy.get(job.id) ?? [];
        handlers.push(label);
        handledBy.set(job.id, handlers);
        await sleep(1);
      });
      return queue;
    }

    const workerA = consumer('worker-a');
    const workerB = consumer('worker-b');
    await Promise.all([workerA.start(), workerB.start()]);

    await waitFor(async () => (await QueueJob.countDocuments({ status: 'completed' })) === total);

    // Every job ran, and no job ran twice.
    expect(handledBy.size).toBe(total);
    for (const [jobId, handlers] of handledBy) {
      expect(handlers, `job ${jobId} was handled ${handlers.length} times`).toHaveLength(1);
    }
    expect([...handledBy.keys()].sort()).toEqual([...ids].sort());

    // Both workers actually took part, otherwise this proves nothing about two.
    const owners = new Set([...handledBy.values()].flat());
    expect(owners.size).toBe(2);

    await expect(workerA.stats()).resolves.toMatchObject({ completed: total, pending: 0, processing: 0 });
  });
});

describe('MongoQueue — failure, backoff and death', () => {
  it('retries with the contract backoff and ends dead after maxAttempts, keeping the row', async () => {
    const queue = makeQueue();
    let calls = 0;
    queue.process('dispatch_event', async () => {
      calls += 1;
      throw new Error(`boom ${calls}`);
    });

    const id = await queue.enqueue('dispatch_event', { eventId: 'evt-doomed' }, { maxAttempts: 3 });
    const _id = new Types.ObjectId(id);

    // Attempt 1 → retry in backoffMs(1).
    const beforeFirst = Date.now();
    await expect(queue.runOnce()).resolves.toBe(1);
    let stored = await QueueJob.findById(_id).exec();
    expect(stored?.status).toBe('pending');
    expect(stored?.attempts).toBe(1);
    expect(stored?.lastError).toBe('boom 1');
    expect(stored?.lockedUntil).toBeNull();
    expect(stored?.lockedBy).toBeNull();
    expect(stored?.runAt.getTime()).toBeGreaterThanOrEqual(beforeFirst + backoffMs(1));

    // Backed off, so it is not due yet.
    await expect(queue.runOnce()).resolves.toBe(0);
    expect(calls).toBe(1);

    // Attempt 2 → still retryable, longer backoff.
    await QueueJob.collection.updateOne({ _id }, { $set: { runAt: new Date() } });
    const beforeSecond = Date.now();
    await expect(queue.runOnce()).resolves.toBe(1);
    stored = await QueueJob.findById(_id).exec();
    expect(stored?.status).toBe('pending');
    expect(stored?.attempts).toBe(2);
    expect(stored?.runAt.getTime()).toBeGreaterThanOrEqual(beforeSecond + backoffMs(2));
    expect(backoffMs(2)).toBeGreaterThan(backoffMs(1));

    // Attempt 3 exhausts maxAttempts → dead.
    await QueueJob.collection.updateOne({ _id }, { $set: { runAt: new Date() } });
    await expect(queue.runOnce()).resolves.toBe(1);
    stored = await QueueJob.findById(_id).exec();
    expect(stored?.status).toBe('dead');
    expect(stored?.attempts).toBe(3);
    expect(stored?.lastError).toBe('boom 3');
    expect(calls).toBe(3);

    // Dead is kept for inspection, never deleted, and never claimed again.
    await expect(QueueJob.countDocuments({ _id })).resolves.toBe(1);
    await QueueJob.collection.updateOne({ _id }, { $set: { runAt: new Date() } });
    await expect(queue.runOnce()).resolves.toBe(0);
    expect(calls).toBe(3);
  });

  it('a handler failure does not stop the rest of the batch', async () => {
    const queue = makeQueue();
    queue.process('dispatch_event', async (job) => {
      if ((job.payload as { eventId: string }).eventId === 'evt-bad') throw new Error('poison');
    });

    await queue.enqueue('dispatch_event', { eventId: 'evt-bad' });
    await queue.enqueue('dispatch_event', { eventId: 'evt-good-1' });
    await queue.enqueue('dispatch_event', { eventId: 'evt-good-2' });

    await expect(queue.runOnce()).resolves.toBe(3);
    await expect(QueueJob.countDocuments({ status: 'completed' })).resolves.toBe(2);
    await expect(QueueJob.countDocuments({ status: 'pending' })).resolves.toBe(1);
  });
});

describe('MongoQueue — lease recovery', () => {
  it('recoverStuck releases a job whose lease expired while processing', async () => {
    const queue = makeQueue();
    let handled = 0;
    queue.process('dispatch_event', async () => {
      handled += 1;
    });

    // A job a worker claimed and then died holding.
    const abandoned = await QueueJob.create({
      name: 'dispatch_event',
      payload: { eventId: 'evt-orphan' },
      status: 'processing',
      attempts: 1,
      maxAttempts: 5,
      runAt: new Date(Date.now() - 60_000),
      lockedUntil: new Date(Date.now() - 1_000),
      lockedBy: 'worker-that-died',
    });

    // Not claimable while it is still marked processing.
    await expect(queue.runOnce()).resolves.toBe(0);
    expect(handled).toBe(0);

    await expect(queue.recoverStuck()).resolves.toEqual({ released: 1, dead: 0 });

    const released = await QueueJob.findById(abandoned._id).exec();
    expect(released?.status).toBe('pending');
    expect(released?.lockedUntil).toBeNull();
    expect(released?.lockedBy).toBeNull();
    // The crashed attempt stays consumed, so a job that keeps killing workers
    // still reaches 'dead' instead of cycling forever.
    expect(released?.attempts).toBe(1);

    await expect(queue.runOnce()).resolves.toBe(1);
    expect(handled).toBe(1);
    await expect(QueueJob.countDocuments({ status: 'completed' })).resolves.toBe(1);
  });

  it('recoverStuck kills a job that ran out of attempts instead of releasing it', async () => {
    const queue = makeQueue();
    const doomed = await QueueJob.create({
      name: 'dispatch_event',
      payload: { eventId: 'evt-poison' },
      status: 'processing',
      attempts: 5,
      maxAttempts: 5,
      runAt: new Date(Date.now() - 60_000),
      lockedUntil: new Date(Date.now() - 1_000),
      lockedBy: 'worker-that-died',
    });

    await expect(queue.recoverStuck()).resolves.toEqual({ released: 0, dead: 1 });
    const stored = await QueueJob.findById(doomed._id).exec();
    expect(stored?.status).toBe('dead');
    expect(stored?.lastError).toMatch(/lease expired/i);
  });

  it('leaves a live lease alone', async () => {
    const queue = makeQueue();
    await QueueJob.create({
      name: 'dispatch_event',
      payload: { eventId: 'evt-busy' },
      status: 'processing',
      attempts: 1,
      maxAttempts: 5,
      runAt: new Date(Date.now() - 60_000),
      lockedUntil: new Date(Date.now() + 60_000),
      lockedBy: 'a-worker-still-working',
    });

    await expect(queue.recoverStuck()).resolves.toEqual({ released: 0, dead: 0 });
    await expect(QueueJob.countDocuments({ status: 'processing' })).resolves.toBe(1);
  });
});

describe('MongoQueue — stats', () => {
  it('reports every status, zeroed when empty', async () => {
    const queue = makeQueue();
    await expect(queue.stats()).resolves.toEqual({
      pending: 0,
      processing: 0,
      completed: 0,
      dead: 0,
    });

    queue.process('dispatch_event', async (job) => {
      if ((job.payload as { eventId: string }).eventId === 'evt-bad') throw new Error('nope');
    });
    await queue.enqueue('dispatch_event', { eventId: 'evt-ok' });
    await queue.enqueue('dispatch_event', { eventId: 'evt-bad' }, { maxAttempts: 1 });
    await queue.enqueue('dispatch_event', { eventId: 'evt-later' }, { delayMs: 60_000 });

    await queue.runOnce();

    await expect(queue.stats()).resolves.toEqual({
      pending: 1,
      processing: 0,
      completed: 1,
      dead: 1,
    });
  });
});
