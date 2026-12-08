import { Schema, model, type HydratedDocument, type Model } from 'mongoose';
import { EVENT_NAMES, EVENT_STATUSES, type EventName, type EventStatus } from '../../contracts';

/**
 * Outbox row lifecycle. Deliberately NOT the contracts' JOB_STATUSES: a job is
 * work a worker was asked to do, an outbox row is a fact waiting to be
 * dispatched, and the two have different terminal states (a job can go 'dead',
 * an event that exhausted its retries is simply 'failed' and still on record).
 */
// Moved into contracts by the orchestrator; re-exported so importers of this
// module keep working unchanged.
export { EVENT_STATUSES, type EventStatus };

/**
 * The transactional outbox. The event row is written in the same operation as
 * the state change that caused it, and a dispatcher picks it up afterwards. If
 * the process dies between "lead created" and "automations ran", the event is
 * still here and gets dispatched on the next tick — which is the whole reason
 * this collection exists instead of an in-process emitter.
 */
export interface EventOutboxAttrs {
  name: EventName;
  payload: Record<string, unknown>;
  /** Chain depth; the dispatcher refuses to go past MAX_EVENT_DEPTH. */
  depth: number;
  correlationId: string | null;
  status: EventStatus;
  attempts: number;
  /** When this row becomes eligible to be claimed. Backoff writes into it. */
  nextAttemptAt: Date;
  lastError: string | null;
  /** Lease held by the worker currently dispatching this row. */
  lockedUntil: Date | null;
  lockedBy: string | null;
  /**
   * Idempotency. A retried HTTP request or a redelivered webhook producing the
   * same key must not produce a second event.
   *
   * Optional, not nullable, and that distinction is load-bearing: a sparse
   * unique index skips documents where the field is ABSENT, not where it is
   * null. Storing an explicit null would make every keyless event collide with
   * every other keyless event.
   */
  dedupeKey?: string;
  occurredAt: Date;
  processedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type EventOutboxDocument = HydratedDocument<EventOutboxAttrs>;

const eventOutboxSchema = new Schema<EventOutboxAttrs>(
  {
    name: { type: String, enum: EVENT_NAMES, required: true, index: true },
    payload: { type: Schema.Types.Mixed, default: () => ({}) },
    depth: { type: Number, default: 0, min: 0 },
    correlationId: { type: String, default: null },
    status: { type: String, enum: EVENT_STATUSES, default: 'pending', required: true },
    attempts: { type: Number, default: 0, min: 0 },
    nextAttemptAt: { type: Date, default: () => new Date(), index: true },
    lastError: { type: String, default: null },
    /**
     * Lease, mirroring the job queue. Without these a worker killed mid-dispatch
     * leaves its row stuck in `processing` forever: the claim filter only looks
     * at `pending`, so nothing ever picks it up again and that event's
     * automations never run.
     */
    lockedUntil: { type: Date, default: null },
    lockedBy: { type: String, default: null },
    // `default: undefined` so the field is omitted, not written as null — see
    // the sparse index below.
    dedupeKey: { type: String, default: undefined },
    occurredAt: { type: Date, default: () => new Date() },
    processedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false, versionKey: false },
);

// The claim query. Compound and in this order because the dispatcher always
// filters on status first and then on due time.
eventOutboxSchema.index({ status: 1, nextAttemptAt: 1 });
// "What happened to lead.created lately" — debugging and replay.
eventOutboxSchema.index({ name: 1, createdAt: -1 });
// Sparse: rows that carry no dedupeKey omit the field entirely and are skipped.
eventOutboxSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });

export const EventOutbox: Model<EventOutboxAttrs> = model<EventOutboxAttrs>('EventOutbox', eventOutboxSchema);

/**
 * Index creation is asynchronous and in-process callers can race it. The
 * dedupe guarantee depends on the unique index actually existing, so anything
 * that relies on it (the worker at boot, tests) awaits this first.
 */
export async function ensureEventIndexes(): Promise<void> {
  await EventOutbox.init();
}
