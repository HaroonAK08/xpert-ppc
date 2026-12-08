import { Types } from 'mongoose';
import {
  DEFAULT_MAX_ATTEMPTS,
  MAX_EVENT_DEPTH,
  type DomainEvent,
  type EventName,
  type EventPayloads,
} from '../../contracts';
import { logger } from '../../infra/logger';
import { EventOutbox, type EventOutboxDocument } from './event.model';

export type AppendOptions = {
  depth?: number;
  correlationId?: string | null;
  /** Appending the same key twice is a no-op that still resolves successfully. */
  dedupeKey?: string | null;
};

/** A claimed row carries its retry state; the dispatcher needs it to decide backoff. */
export type ClaimedEvent = DomainEvent & { attempts: number };

const DUPLICATE_KEY_ERROR = 11000;

function isDuplicateKeyError(error: unknown): boolean {
  // The driver's MongoServerError is not exported in a form worth importing just
  // for a numeric code check.
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === DUPLICATE_KEY_ERROR;
}

function toDomainEvent(document: EventOutboxDocument): ClaimedEvent {
  return {
    id: document._id.toString(),
    name: document.name,
    // Mixed is untyped on the way out of Mongo. The write side is the one that
    // enforces the payload shape against EventPayloads; re-validating every row
    // on read would duplicate that without catching anything new.
    payload: document.payload as EventPayloads[EventName],
    depth: document.depth,
    correlationId: document.correlationId ?? null,
    occurredAt: document.occurredAt,
    attempts: document.attempts,
  };
}

/**
 * Writes one event to the outbox and returns its id.
 *
 * Returns null instead of throwing in the two refusal cases (depth exceeded,
 * write failed) because append is called from inside a user's request: an
 * automation chain that ran too deep is a system problem to log, not a 500 for
 * the person who edited a lead. A duplicate dedupeKey is not a refusal — it
 * resolves with the id of the row that already exists.
 */
export async function append<N extends EventName>(
  name: N,
  payload: EventPayloads[N],
  options: AppendOptions = {},
): Promise<string | null> {
  const depth = options.depth ?? 0;
  const correlationId = options.correlationId ?? null;
  const dedupeKey = options.dedupeKey ?? null;

  if (depth > MAX_EVENT_DEPTH) {
    logger.error(
      { event: name, depth, maxDepth: MAX_EVENT_DEPTH, correlationId },
      'event refused: chain depth exceeded — an automation is probably feeding itself',
    );
    return null;
  }

  try {
    const created = await EventOutbox.create({
      name,
      payload: payload as unknown as Record<string, unknown>,
      depth,
      correlationId,
      // Omitted rather than nulled: the sparse unique index only ignores rows
      // where the field is absent.
      ...(dedupeKey ? { dedupeKey } : {}),
      status: 'pending',
      attempts: 0,
      nextAttemptAt: new Date(),
      occurredAt: new Date(),
    });
    return created._id.toString();
  } catch (error) {
    if (dedupeKey && isDuplicateKeyError(error)) {
      // Expected: the same logical event arrived twice. Hand back the first row.
      const existing = await EventOutbox.findOne({ dedupeKey }).select({ _id: 1 }).lean().exec();
      if (existing) {
        logger.debug({ event: name, dedupeKey, eventId: existing._id.toString() }, 'event deduped');
        return existing._id.toString();
      }
    }
    logger.error({ err: error, event: name, depth, correlationId, dedupeKey }, 'event append failed');
    return null;
  }
}

/**
 * Claims up to `limit` due events for this worker.
 *
 * One atomic findOneAndUpdate per row rather than a find-then-update: the
 * status flip and the selection happen in the same server-side operation, so
 * two workers polling at the same instant cannot both take the same row. The
 * loop is the cost of that guarantee and it is the right trade — a double
 * dispatch means a duplicate email.
 */
/**
 * How long a claim is held. Long enough for a slow rule chain to finish, short
 * enough that a crashed worker's backlog does not stall for long.
 */
export const EVENT_LEASE_MS = 120_000;

export async function claimBatch(limit: number, workerId = 'default'): Promise<ClaimedEvent[]> {
  const claimed: ClaimedEvent[] = [];
  if (limit <= 0) return claimed;

  const now = new Date();
  for (let taken = 0; taken < limit; taken += 1) {
    const document = await EventOutbox.findOneAndUpdate(
      {
        nextAttemptAt: { $lte: now },
        $or: [
          { status: 'pending' },
          // A row whose lease lapsed: the worker that claimed it did not
          // survive. Reclaiming here is what stops a crash from stranding an
          // event permanently.
          { status: 'processing', lockedUntil: { $lt: now } },
        ],
      },
      { $set: { status: 'processing', lockedUntil: new Date(now.getTime() + EVENT_LEASE_MS), lockedBy: workerId } },
      // Oldest due first, so a backlog drains in the order things happened.
      { sort: { nextAttemptAt: 1, _id: 1 }, new: true },
    ).exec();

    if (!document) break;
    claimed.push(toDomainEvent(document));
  }

  return claimed;
}

export async function markDone(id: string | Types.ObjectId): Promise<void> {
  await EventOutbox.updateOne(
    { _id: new Types.ObjectId(id) },
    { $set: { status: 'done', processedAt: new Date(), lastError: null } },
  ).exec();
}

/**
 * Records a failed dispatch. Passing a `nextAttemptAt` schedules a retry and
 * returns the row to 'pending'; omitting it, or exhausting DEFAULT_MAX_ATTEMPTS,
 * leaves it 'failed' so it stops being claimed but stays on record for
 * inspection and manual replay. Nothing is deleted on failure.
 */
export async function markFailed(
  id: string | Types.ObjectId,
  error: unknown,
  nextAttemptAt?: Date | null,
): Promise<void> {
  const _id = new Types.ObjectId(id);
  const message = error instanceof Error ? error.message : String(error);

  const current = await EventOutbox.findById(_id).select({ attempts: 1 }).lean().exec();
  const attempts = (current?.attempts ?? 0) + 1;
  const retryable = Boolean(nextAttemptAt) && attempts < DEFAULT_MAX_ATTEMPTS;

  await EventOutbox.updateOne(
    { _id },
    {
      $set: {
        status: retryable ? 'pending' : 'failed',
        attempts,
        lastError: message.slice(0, 2000),
        ...(nextAttemptAt ? { nextAttemptAt } : {}),
      },
    },
  ).exec();

  if (!retryable) {
    logger.error({ eventId: _id.toString(), attempts, lastError: message }, 'event dispatch given up on');
  }
}

export async function pendingCount(): Promise<number> {
  return EventOutbox.countDocuments({ status: 'pending' }).exec();
}

/** Read one row back, mostly for tests and an admin inspection endpoint. */
export async function findById(id: string | Types.ObjectId): Promise<EventOutboxDocument | null> {
  return EventOutbox.findById(new Types.ObjectId(id)).exec();
}

/**
 * Release events abandoned by a worker that died holding a lease.
 *
 * `claimBatch` already reclaims a lapsed lease when it next runs, so this is
 * belt and braces for the boot path: a restart frees the previous run's
 * orphans immediately instead of leaving them until something happens to be due.
 */
export async function recoverStuckEvents(now: Date = new Date()): Promise<{ released: number }> {
  const result = await EventOutbox.updateMany(
    { status: 'processing', lockedUntil: { $lt: now } },
    { $set: { status: 'pending', lockedUntil: null, lockedBy: null } },
  ).exec();
  return { released: result.modifiedCount };
}
