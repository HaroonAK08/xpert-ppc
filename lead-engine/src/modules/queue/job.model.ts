import { Schema, model, type HydratedDocument, type Model } from 'mongoose';
import { DEFAULT_MAX_ATTEMPTS, JOB_NAMES, JOB_STATUSES, type JobName, type JobStatus } from '../../contracts';

/**
 * The durable job row behind the Mongo `JobQueue` adapter.
 *
 * Mongoose lives here and nowhere else outside this module: when BullMQ replaces
 * this adapter, this file and `mongo-queue.ts` are the only things deleted.
 *
 * The row is a lease, not a message. A worker takes it by stamping
 * `lockedUntil`/`lockedBy` atomically; if that worker dies the lease simply
 * expires and the row becomes claimable again. There is no separate "is the
 * worker alive" bookkeeping to get out of sync, which is the whole point.
 */
export interface JobAttrs {
  name: JobName;
  payload: Record<string, unknown>;
  status: JobStatus;
  /** Incremented at claim time, not at failure time: a worker that crashes
   *  mid-handler has still consumed an attempt, so a poison job cannot loop
   *  forever by killing its worker before the failure is recorded. */
  attempts: number;
  maxAttempts: number;
  /** When the job becomes eligible. `delayMs` and retry backoff both write here. */
  runAt: Date;
  /** Lease expiry. Null means unheld. A past value means the holder is gone. */
  lockedUntil: Date | null;
  lockedBy: string | null;
  lastError: string | null;
  /**
   * Idempotency. A retried HTTP request or a redelivered webhook producing the
   * same key must not produce a second job.
   *
   * Optional, not nullable, and that distinction is load-bearing: a sparse
   * unique index skips documents where the field is ABSENT, not where it is
   * null. Storing an explicit null would make every keyless job collide with
   * every other keyless job and only the first would ever insert. This exact
   * bug was already found once in this project, on the event outbox.
   */
  dedupeKey?: string;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type JobDocument = HydratedDocument<JobAttrs>;

const jobSchema = new Schema<JobAttrs>(
  {
    name: { type: String, enum: JOB_NAMES, required: true, index: true },
    payload: { type: Schema.Types.Mixed, default: () => ({}) },
    status: { type: String, enum: JOB_STATUSES, default: 'pending', required: true },
    attempts: { type: Number, default: 0, min: 0 },
    maxAttempts: { type: Number, default: DEFAULT_MAX_ATTEMPTS, min: 1 },
    runAt: { type: Date, default: () => new Date(), index: true },
    lockedUntil: { type: Date, default: null },
    lockedBy: { type: String, default: null },
    lastError: { type: String, default: null },
    // `default: undefined` so the field is omitted entirely, never written as
    // null — see the sparse index below.
    dedupeKey: { type: String, default: undefined },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false, versionKey: false, collection: 'jobs' },
);

// The claim query, field-for-field and in its filter order. Every poll tick runs
// this; without the index each tick is a collection scan.
jobSchema.index({ status: 1, runAt: 1, lockedUntil: 1 });
// "How is dispatch_event doing" — stats(), dashboards, debugging a stuck name.
jobSchema.index({ name: 1, status: 1 });
// Sparse: rows that carry no dedupeKey omit the field and are skipped entirely.
jobSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });

export const QueueJob: Model<JobAttrs> = model<JobAttrs>('QueueJob', jobSchema);

/**
 * Index creation is asynchronous and in-process callers can race it. The dedupe
 * guarantee IS the unique index, so anything relying on it (the worker at boot,
 * tests) awaits this before enqueueing.
 */
export async function ensureJobIndexes(): Promise<void> {
  await QueueJob.init();
}
