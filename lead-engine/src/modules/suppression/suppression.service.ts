import type { SuppressionReason } from '../../contracts';
import { logger } from '../../infra/logger';
import { Suppression, suppressionKey, type SuppressionDocument } from './suppression.model';

export type SuppressInput = {
  email: string;
  reason: SuppressionReason;
  source: string;
  notes?: string;
};

export type SuppressionListOptions = {
  page?: number;
  pageSize?: number;
  reason?: SuppressionReason;
};

export type SuppressionListResult = {
  items: SuppressionDocument[];
  total: number;
  page: number;
  pageSize: number;
};

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

/**
 * Idempotent by construction. Suppression is triggered from places that retry —
 * a webhook redelivery, a double-clicked unsubscribe link, a re-run import — so
 * calling it twice must be indistinguishable from calling it once.
 *
 * On a repeat, the reason and source are refreshed and `createdAt` is kept: the
 * question "since when has this address been suppressed" must keep its original
 * answer, while "why is it suppressed right now" should reflect the latest
 * event. Either way the address stays on the list; the gate only reads presence.
 */
export async function suppress(
  email: string,
  reason: SuppressionReason,
  source: string,
  notes?: string,
): Promise<SuppressionDocument> {
  const key = suppressionKey(email);
  if (!key) {
    throw new Error('Cannot suppress an empty email address.');
  }

  const update: Record<string, unknown> = { reason, source };
  // Only overwrite notes when the caller actually has something to say; a
  // webhook with no note must not erase an operator's explanation.
  if (notes !== undefined) update['notes'] = notes;

  const document = await Suppression.findOneAndUpdate(
    { emailNormalized: key },
    { $set: update, $setOnInsert: { emailNormalized: key } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).exec();

  logger.info({ emailDomain: key.split('@')[1] ?? 'unknown', reason, source }, 'address suppressed');
  return document as SuppressionDocument;
}

/** The single read the eligibility gate performs. */
export async function isSuppressed(email: string | null | undefined): Promise<boolean> {
  const key = suppressionKey(email);
  if (!key) return false;
  const found = await Suppression.exists({ emailNormalized: key }).exec();
  return found !== null;
}

/** Returns the row if present, for an admin screen that wants the reason. */
export async function findSuppression(email: string | null | undefined): Promise<SuppressionDocument | null> {
  const key = suppressionKey(email);
  if (!key) return null;
  return Suppression.findOne({ emailNormalized: key }).exec();
}

/**
 * Removes an address from the list. Returns false when it was not on it, so a
 * caller can tell "undone" from "there was nothing to undo" — an admin UI that
 * reports success for a no-op teaches operators to trust the wrong thing.
 *
 * This does NOT reset a lead's `emailStatus`: un-suppressing an address is an
 * operator decision about the list, while `unsubscribed` is a statement the
 * person themselves made. Re-subscribing someone must be an explicit, separate,
 * consented act.
 */
export async function unsuppress(email: string | null | undefined): Promise<boolean> {
  const key = suppressionKey(email);
  if (!key) return false;
  const result = await Suppression.deleteOne({ emailNormalized: key }).exec();
  const removed = (result.deletedCount ?? 0) > 0;
  if (removed) logger.info({ emailDomain: key.split('@')[1] ?? 'unknown' }, 'address un-suppressed');
  return removed;
}

export async function list(options: SuppressionListOptions = {}): Promise<SuppressionListResult> {
  const page = Math.max(1, Math.trunc(options.page ?? 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(options.pageSize ?? DEFAULT_PAGE_SIZE)));
  const filter = options.reason ? { reason: options.reason } : {};

  const [items, total] = await Promise.all([
    Suppression.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .exec(),
    Suppression.countDocuments(filter).exec(),
  ]);

  return { items, total, page, pageSize };
}

export type SerializedSuppression = {
  id: string;
  email: string;
  reason: SuppressionReason;
  source: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

/** `emailNormalized` is an internal key name; the wire calls it `email`. */
export function serializeSuppression(document: SuppressionDocument): SerializedSuppression {
  return {
    id: document.id as string,
    email: document.emailNormalized,
    reason: document.reason,
    source: document.source,
    notes: document.notes,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  };
}

export function serializeSuppressions(documents: SuppressionDocument[]): SerializedSuppression[] {
  return documents.map(serializeSuppression);
}
