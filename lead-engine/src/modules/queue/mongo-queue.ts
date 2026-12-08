import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import {
  DEFAULT_MAX_ATTEMPTS,
  JOB_STATUSES,
  backoffMs,
  type EnqueueOptions,
  type Job,
  type JobHandler,
  type JobName,
  type JobPayloads,
  type JobQueue,
  type JobStatus,
} from '../../contracts';
import { env } from '../../config/env';
import { logger } from '../../infra/logger';
import { QueueJob, ensureJobIndexes, type JobDocument } from './job.model';

/**
 * How long a claim is held before the job is considered abandoned.
 *
 * This is the only crash-recovery mechanism: a worker that is SIGKILLed, OOMs
 * or loses its network mid-handler never writes a terminal status, so the row
 * would sit in 'processing' forever. Instead the lease lapses and the next
 * claim (or `recoverStuck`) takes it back.
 *
 * The number is a trade between two failure modes. Too short and a slow-but-
 * healthy handler gets its job stolen and runs twice; too long and a crashed
 * worker's backlog stalls for that whole window. Two minutes sits above
 * anything a handler here should take (the slowest is an SMTP send, which is
 * seconds with a ~30s timeout) while bounding recovery lag to two minutes.
 */
export const JOB_LEASE_MS = 120_000;

/** How long `stop()` waits for in-flight handlers before giving up on them. */
const DEFAULT_DRAIN_TIMEOUT_MS = 10_000;

/** Mongo's duplicate-key code. Not worth importing MongoServerError to check. */
const DUPLICATE_KEY_ERROR = 11000;

const MAX_ERROR_LENGTH = 2000;

export type MongoQueueOptions = {
  /** Identifies the lease holder in `lockedBy`. Defaults to pid + a random suffix. */
  workerId?: string;
  /** Poll interval. Defaults to `env.WORKER_TICK_MS`. */
  tickMs?: number;
  /** Jobs claimed per tick. Defaults to `env.WORKER_BATCH_SIZE`. */
  batchSize?: number;
  leaseMs?: number;
  drainTimeoutMs?: number;
};

/**
 * Type-erased handler storage. `process<N>` guarantees the handler registered
 * under a name only ever receives that name's `Job<N>`, but a heterogeneous Map
 * cannot express that correspondence in TypeScript — the key and the value type
 * would have to be correlated. The cast is confined to `process()`/`run()`; the
 * public surface stays precisely typed.
 */
type ErasedHandler = (job: Job) => Promise<void>;

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === DUPLICATE_KEY_ERROR;
}

function toJob(document: JobDocument): Job {
  return {
    id: document._id.toString(),
    name: document.name,
    // Mixed is untyped coming out of Mongo. `enqueue` is the side that enforces
    // the shape against JobPayloads; re-validating every claimed row would
    // duplicate that without catching anything new.
    payload: document.payload as JobPayloads[JobName],
    attempts: document.attempts,
    maxAttempts: document.maxAttempts,
  };
}

function describe(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, MAX_ERROR_LENGTH);
}

/**
 * The Mongo adapter for `JobQueue`.
 *
 * Safe to run in several processes at once: claiming is a single server-side
 * `findOneAndUpdate`, so the selection and the status flip cannot be split by
 * another worker's poll. That is the same guarantee the event outbox's
 * `claimBatch` relies on, extended with a lease so a claim also survives the
 * claimer dying.
 */
export class MongoQueue implements JobQueue {
  private readonly handlers = new Map<JobName, ErasedHandler>();
  private readonly inFlight = new Set<Promise<void>>();

  readonly workerId: string;
  private readonly tickMs: number;
  private readonly batchSize: number;
  private readonly leaseMs: number;
  private readonly drainTimeoutMs: number;

  private running = false;
  private stopping = false;
  private timer: NodeJS.Timeout | null = null;
  private tickInProgress: Promise<void> | null = null;

  constructor(options: MongoQueueOptions = {}) {
    // Env supplies the defaults; every one of them is overridable so a test (or
    // a second queue with different throughput needs) does not have to mutate
    // process.env to get a different cadence.
    this.workerId = options.workerId ?? `${process.pid}-${randomUUID().slice(0, 8)}`;
    this.tickMs = options.tickMs ?? env.WORKER_TICK_MS;
    this.batchSize = options.batchSize ?? env.WORKER_BATCH_SIZE;
    this.leaseMs = options.leaseMs ?? JOB_LEASE_MS;
    this.drainTimeoutMs = options.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS;
  }

  // ---------------------------------------------------------------- producing

  async enqueue<N extends JobName>(
    name: N,
    payload: JobPayloads[N],
    options: EnqueueOptions = {},
  ): Promise<string> {
    const delayMs = Math.max(0, options.delayMs ?? 0);
    const dedupeKey = options.dedupeKey;

    try {
      const created = await QueueJob.create({
        name,
        payload: payload as unknown as Record<string, unknown>,
        status: 'pending',
        attempts: 0,
        maxAttempts: options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
        runAt: new Date(Date.now() + delayMs),
        lockedUntil: null,
        lockedBy: null,
        lastError: null,
        // Omitted rather than nulled: the sparse unique index only skips rows
        // where the field is absent.
        ...(dedupeKey ? { dedupeKey } : {}),
        completedAt: null,
      });
      return created._id.toString();
    } catch (error) {
      if (dedupeKey && isDuplicateKeyError(error)) {
        // Expected: the same logical job arrived twice. Hand back the first row
        // rather than throwing — the caller asked for the work to exist, and it
        // does.
        const existing = await QueueJob.findOne({ dedupeKey }).select({ _id: 1 }).lean().exec();
        if (existing) {
          logger.debug({ job: name, dedupeKey, jobId: existing._id.toString() }, 'job deduped');
          return existing._id.toString();
        }
      }
      throw error;
    }
  }

  // ---------------------------------------------------------------- consuming

  process<N extends JobName>(name: N, handler: JobHandler<N>): void {
    if (this.handlers.has(name)) {
      logger.warn({ job: name }, 'replacing an already-registered job handler');
    }
    // See the ErasedHandler note: the Map key is what makes this sound.
    this.handlers.set(name, handler as ErasedHandler);
  }

  async start(): Promise<void> {
    if (this.running) return;
    // The dedupe guarantee is the unique index; do not start consuming (or let
    // callers enqueue through a started queue) before it exists.
    await ensureJobIndexes();
    this.running = true;
    this.stopping = false;
    logger.info(
      { workerId: this.workerId, tickMs: this.tickMs, batchSize: this.batchSize, names: [...this.handlers.keys()] },
      'queue started',
    );
    this.schedule(0);
  }

  /**
   * Stops polling and waits for in-flight handlers to finish.
   *
   * Handlers that outlast `drainTimeoutMs` are abandoned rather than waited on
   * forever — their leases expire and another worker (or `recoverStuck`) picks
   * the jobs up, which is strictly better than a shutdown that never completes.
   */
  async stop(): Promise<void> {
    this.running = false;
    this.stopping = true;

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    // A tick already underway may still be claiming; let it finish adding to
    // inFlight before we decide what to drain.
    if (this.tickInProgress) await this.tickInProgress;

    await this.drain();
    this.stopping = false;
    logger.info({ workerId: this.workerId }, 'queue stopped');
  }

  /**
   * Claims and runs at most one batch, awaiting every handler it started.
   * Returns how many jobs were claimed.
   *
   * Independent of `start()`: a one-shot pass for a cron-style invocation, and
   * what the tests use to step the queue deterministically instead of racing a
   * poll interval.
   */
  async runOnce(): Promise<number> {
    const claimed = await this.pump();
    await this.drain();
    return claimed;
  }

  // ------------------------------------------------------------ observability

  /** Counts by status. Every status is present, zeroed, so a caller can render
   *  the row without knowing which ones happen to exist today. */
  async stats(): Promise<Record<JobStatus, number>> {
    const counts = Object.fromEntries(JOB_STATUSES.map((status) => [status, 0])) as Record<JobStatus, number>;
    const rows = await QueueJob.aggregate<{ _id: JobStatus; count: number }>([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).exec();

    for (const row of rows) {
      if (Object.prototype.hasOwnProperty.call(counts, row._id)) counts[row._id] = row.count;
    }
    return counts;
  }

  /**
   * Releases jobs whose lease expired while still 'processing' — i.e. whose
   * worker died. Normally unnecessary, because the claim query already ignores
   * expired leases; it exists so a job stuck under a name no worker currently
   * registers still gets freed, and so an operator can force recovery.
   *
   * `runAt` is deliberately left alone: it is already in the past, and
   * rewriting it would push a long-waiting job behind newer ones. Attempts are
   * left consumed, so a job that keeps killing its worker still reaches 'dead'
   * instead of cycling forever.
   */
  async recoverStuck(now: Date = new Date()): Promise<{ released: number; dead: number }> {
    const expired = { status: 'processing', lockedUntil: { $ne: null, $lt: now } };

    const exhausted = await QueueJob.updateMany(
      { ...expired, $expr: { $gte: ['$attempts', '$maxAttempts'] } },
      {
        $set: {
          status: 'dead',
          lockedUntil: null,
          lockedBy: null,
          lastError: 'lease expired with no attempts left — the worker holding this job did not survive it',
        },
      },
    ).exec();

    const released = await QueueJob.updateMany(
      { ...expired, $expr: { $lt: ['$attempts', '$maxAttempts'] } },
      { $set: { status: 'pending', lockedUntil: null, lockedBy: null } },
    ).exec();

    const total = exhausted.modifiedCount + released.modifiedCount;
    if (total > 0) {
      logger.warn(
        { workerId: this.workerId, released: released.modifiedCount, dead: exhausted.modifiedCount },
        'recovered jobs from expired leases',
      );
    }
    // The breakdown, not a total: an operator needs to know how many jobs were
    // retried versus how many were given up on.
    return { released: released.modifiedCount, dead: exhausted.modifiedCount };
  }

  // --------------------------------------------------------------- internals

  private schedule(delay: number): void {
    if (!this.running) return;
    const timer = setTimeout(() => {
      this.timer = null;
      const tick = this.pump()
        .catch((error: unknown) => {
          // A failed poll must not kill the loop: Mongo blips, we try again.
          logger.error({ err: error, workerId: this.workerId }, 'queue tick failed');
          return 0;
        })
        .then(() => {
          this.tickInProgress = null;
          this.schedule(this.tickMs);
        });
      this.tickInProgress = tick;
    }, delay);
    // Unref'd so a queue someone forgot to stop cannot hold a process (or a
    // test runner) open. The mongoose connection is what keeps the real worker
    // alive, and stop() clears this timer explicitly.
    timer.unref?.();
    this.timer = timer;
  }

  /**
   * Claims up to `batchSize` jobs and dispatches them. Handlers are started,
   * not awaited: the whole batch runs concurrently and the next tick can claim
   * more while they work.
   *
   * Names are visited round-robin rather than draining one name at a time, so a
   * flood of `dispatch_event` cannot starve `send_sequence_step`.
   */
  private async pump(): Promise<number> {
    const names = [...this.handlers.keys()];
    if (names.length === 0 || this.stopping) return 0;

    let budget = this.batchSize;
    let claimed = 0;
    let claimedThisPass = true;

    while (budget > 0 && claimedThisPass && !this.stopping) {
      claimedThisPass = false;
      for (const name of names) {
        if (budget <= 0 || this.stopping) break;
        const job = await this.claim(name);
        if (!job) continue;
        claimedThisPass = true;
        budget -= 1;
        claimed += 1;
        this.track(this.run(job));
      }
    }

    return claimed;
  }

  /**
   * The atomic, lease-based claim. One `findOneAndUpdate` per row: the match,
   * the status flip, the lease stamp and the attempt increment are a single
   * server-side operation, so two workers polling in the same millisecond
   * cannot both take the row. A find-then-update would leave exactly that gap,
   * and a double claim here means a duplicate email.
   */
  private async claim(name: JobName): Promise<Job | null> {
    const now = new Date();
    const document = await QueueJob.findOneAndUpdate(
      {
        name,
        status: 'pending',
        runAt: { $lte: now },
        // Belt and braces: a pending row should have no lease, but a lapsed one
        // is claimable either way.
        $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }],
      },
      {
        $set: {
          status: 'processing',
          lockedUntil: new Date(now.getTime() + this.leaseMs),
          lockedBy: this.workerId,
        },
        $inc: { attempts: 1 },
      },
      // Oldest due first so a backlog drains in the order the work arrived.
      { sort: { runAt: 1, _id: 1 }, returnDocument: 'after' },
    ).exec();

    return document ? toJob(document) : null;
  }

  private track(promise: Promise<void>): void {
    this.inFlight.add(promise);
    void promise.finally(() => this.inFlight.delete(promise));
  }

  /** Never rejects: the returned promise is what `stop()` drains on. */
  private async run(job: Job): Promise<void> {
    const handler = this.handlers.get(job.name);
    if (!handler) {
      // Registration changed under us. Put it back rather than burning the job.
      await this.release(job);
      return;
    }

    try {
      await handler(job);
      await QueueJob.updateOne(
        { _id: new Types.ObjectId(job.id) },
        {
          $set: {
            status: 'completed',
            completedAt: new Date(),
            lockedUntil: null,
            lockedBy: null,
            lastError: null,
          },
        },
      ).exec();
      logger.debug({ jobId: job.id, job: job.name, attempts: job.attempts }, 'job completed');
    } catch (error) {
      await this.fail(job, error).catch((writeError: unknown) => {
        // The handler failed and so did recording that. The lease still lapses,
        // so the job comes back; losing the error text is the lesser evil.
        logger.error({ err: writeError, jobId: job.id, job: job.name }, 'failed to record job failure');
      });
    }
  }

  /**
   * `attempts` was already incremented at claim time, so it is the number of
   * tries used including this one. Exhausted jobs become 'dead' and STAY in the
   * collection: a job nobody can see is a job nobody fixes.
   */
  private async fail(job: Job, error: unknown): Promise<void> {
    const message = describe(error);
    const exhausted = job.attempts >= job.maxAttempts;

    await QueueJob.updateOne(
      { _id: new Types.ObjectId(job.id) },
      {
        $set: {
          status: exhausted ? 'dead' : 'pending',
          lastError: message,
          lockedUntil: null,
          lockedBy: null,
          // Only a retry needs a new eligibility time; a dead job keeps the one
          // it had so the record still says when it was last due.
          ...(exhausted ? {} : { runAt: new Date(Date.now() + backoffMs(job.attempts)) }),
        },
      },
    ).exec();

    if (exhausted) {
      logger.error(
        { jobId: job.id, job: job.name, attempts: job.attempts, maxAttempts: job.maxAttempts, lastError: message },
        'job dead after exhausting its attempts — kept for inspection',
      );
    } else {
      logger.warn(
        { jobId: job.id, job: job.name, attempts: job.attempts, retryInMs: backoffMs(job.attempts) },
        'job failed, scheduled for retry',
      );
    }
  }

  private async release(job: Job): Promise<void> {
    logger.warn({ jobId: job.id, job: job.name }, 'no handler registered for a claimed job; releasing it');
    await QueueJob.updateOne(
      { _id: new Types.ObjectId(job.id) },
      { $set: { status: 'pending', lockedUntil: null, lockedBy: null }, $inc: { attempts: -1 } },
    ).exec();
  }

  /** Waits for every in-flight handler, or `drainTimeoutMs`, whichever is first. */
  private async drain(): Promise<void> {
    if (this.inFlight.size === 0) return;

    const timedOut = Symbol('drain-timeout');
    const expiry = new Promise<typeof timedOut>((resolve) => {
      const timer = setTimeout(() => resolve(timedOut), this.drainTimeoutMs);
      timer.unref?.();
    });
    const settled = (async () => {
      // A handler can enqueue work that lands in the same set, so re-check.
      while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
    })();

    if ((await Promise.race([settled, expiry])) === timedOut) {
      logger.warn(
        { workerId: this.workerId, stillRunning: this.inFlight.size, drainTimeoutMs: this.drainTimeoutMs },
        'drain timed out; abandoning in-flight jobs — their leases will expire and be re-claimed',
      );
    }
  }
}
