import mongoose from 'mongoose';
import type { ZodType } from 'zod';
import { ValidationError } from '../../core/errors';
import type { DenyReason, EmailPurpose, SequenceStep, UnenrollReason } from '../../contracts';
import { Sequence, type SequenceAttrs } from './sequence.model';
import { createSequenceSchema, sequenceStepsSchema, updateSequenceSchema } from './sequence.schemas';

/* ------------------------------------------------------------------ *
 * Pure helpers — no database, no mongoose. The scheduling arithmetic
 * and the deny-reason policy are the parts worth testing in isolation.
 * ------------------------------------------------------------------ */

export const MS_PER_HOUR = 3_600_000;

/** `delayHours` is relative to the previous step, or to enrollment for step 0. */
export function computeNextSendAt(delayHours: number, from: Date = new Date()): Date {
  const hours = Number.isFinite(delayHours) ? Math.max(0, delayHours) : 0;
  return new Date(from.getTime() + hours * MS_PER_HOUR);
}

/** `undefined` when the index is past the end — the sequence is finished. */
export function nextSendAtForStep(
  steps: readonly SequenceStep[],
  index: number,
  from: Date = new Date(),
): Date | undefined {
  const step = steps[index];
  if (!step) return undefined;
  return computeNextSendAt(step.delayHours, from);
}

/**
 * Deny reasons that will not resolve themselves while the sequence runs.
 *
 * Unsubscribed, suppressed, bounced and complained are all statements about the
 * person or the address that no later step can undo. `no_consent` is here for a
 * different reason: a marketing enrollment whose consent was withdrawn must stop
 * rather than silently skip every remaining step while still counting as active.
 *
 * Everything else (a missing or malformed address, a frequency cap) is treated
 * as "skip this step", because it may well be fixed before the next one.
 */
const TERMINAL_DENY_REASONS = new Set<DenyReason>([
  'unsubscribed',
  'suppressed',
  'bounced',
  'complained',
  'no_consent',
  // The scheduler normally stops a disabled sequence before the gate is even
  // reached; this is here so the two paths agree if the gate gets there first.
  'sequence_disabled',
]);

export function isTerminalDenyReason(reason: DenyReason): boolean {
  return TERMINAL_DENY_REASONS.has(reason);
}

/**
 * CONTRACT GAP: `UNENROLL_REASONS` has no values for 'bounced' or 'complained',
 * so both map to 'suppressed' — the address has in effect been taken out of
 * circulation either way, and the precise cause is kept on the ledger row's
 * `denyReason`. `no_consent` maps to 'consent_revoked'.
 */
export function unenrollReasonForDeny(reason: DenyReason): UnenrollReason {
  switch (reason) {
    case 'unsubscribed':
      return 'unsubscribed';
    case 'no_consent':
      return 'consent_revoked';
    case 'suppressed':
    case 'bounced':
    case 'complained':
      return 'suppressed';
    case 'sequence_disabled':
      return 'sequence_disabled';
    default:
      return 'manual';
  }
}

/* ------------------------------------------------------------------ *
 * Records and the store port
 * ------------------------------------------------------------------ */

export type SequenceRecord = {
  id: string;
  name: string;
  description: string;
  steps: SequenceStep[];
  enabled: boolean;
  purpose: EmailPurpose;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type SequenceWritable = {
  name: string;
  description: string;
  steps: SequenceStep[];
  enabled: boolean;
  purpose: EmailPurpose;
  createdBy: string | null;
};

export type SequenceListFilter = {
  enabled?: boolean | undefined;
  purpose?: EmailPurpose | undefined;
  search?: string | undefined;
  page: number;
  pageSize: number;
};

export type SequenceListResult = {
  items: SequenceRecord[];
  total: number;
  page: number;
  pageSize: number;
};

/**
 * The seam that keeps mongoose out of the decision logic — the same reason the
 * lead module has a repository. A fake implementation is what lets the enroll
 * rules be unit-tested without a database.
 */
export interface SequenceStore {
  create(input: SequenceWritable): Promise<SequenceRecord>;
  findById(id: string): Promise<SequenceRecord | null>;
  update(id: string, patch: Partial<SequenceWritable>): Promise<SequenceRecord | null>;
  list(filter: SequenceListFilter): Promise<SequenceListResult>;
  remove(id: string): Promise<boolean>;
}

type SequenceLean = SequenceAttrs & { _id: mongoose.Types.ObjectId };

function toRecord(document: SequenceLean): SequenceRecord {
  return {
    id: document._id.toString(),
    name: document.name,
    description: document.description ?? '',
    // Subdocuments come back as mongoose arrays; copy to plain objects so a
    // caller cannot accidentally mutate a live document through the record.
    steps: (document.steps ?? []).map((step) => ({
      delayHours: step.delayHours,
      subject: step.subject,
      body: step.body,
    })),
    enabled: document.enabled ?? false,
    purpose: document.purpose,
    createdBy: document.createdBy ?? null,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  };
}

export function createMongoSequenceStore(): SequenceStore {
  return {
    async create(input) {
      const created = await Sequence.create(input);
      return toRecord(created.toObject() as SequenceLean);
    },

    async findById(id) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const found = await Sequence.findById(id).lean<SequenceLean>().exec();
      return found ? toRecord(found) : null;
    },

    async update(id, patch) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const updated = await Sequence.findByIdAndUpdate(
        id,
        { $set: patch },
        { new: true, runValidators: true },
      )
        .lean<SequenceLean>()
        .exec();
      return updated ? toRecord(updated) : null;
    },

    async list(filter) {
      const query: mongoose.FilterQuery<SequenceAttrs> = {};
      if (filter.enabled !== undefined) query.enabled = filter.enabled;
      if (filter.purpose) query.purpose = filter.purpose;
      if (filter.search) {
        // Escaped: an operator pasted into a search box is a search term here,
        // not a regex the caller gets to run against the collection.
        const escaped = filter.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.name = { $regex: escaped, $options: 'i' };
      }

      const [items, total] = await Promise.all([
        Sequence.find(query)
          .sort({ createdAt: -1, _id: -1 })
          .skip((filter.page - 1) * filter.pageSize)
          .limit(filter.pageSize)
          .lean<SequenceLean[]>()
          .exec(),
        Sequence.countDocuments(query).exec(),
      ]);

      return { items: items.map(toRecord), total, page: filter.page, pageSize: filter.pageSize };
    },

    async remove(id) {
      if (!mongoose.Types.ObjectId.isValid(id)) return false;
      const deleted = await Sequence.findByIdAndDelete(id).lean().exec();
      return deleted !== null;
    },
  };
}

let defaultStore: SequenceStore | null = null;

export function sequenceStore(): SequenceStore {
  if (!defaultStore) defaultStore = createMongoSequenceStore();
  return defaultStore;
}

/** Test and wiring seam. Passing null restores the mongoose-backed store. */
export function setSequenceStore(store: SequenceStore | null): void {
  defaultStore = store;
}

/* ------------------------------------------------------------------ *
 * CRUD
 * ------------------------------------------------------------------ */

export type CreateSequenceInput = {
  name: string;
  description?: string | undefined;
  steps?: SequenceStep[] | undefined;
  enabled?: boolean | undefined;
  purpose: EmailPurpose;
  createdBy?: string | null | undefined;
};

/** Throws ValidationError with every offending field, as the HTTP layer does. */
function parse<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new ValidationError(
    'This sequence could not be saved.',
    result.error.issues.map((issue) => ({
      field: issue.path.join('.') || '(root)',
      message: issue.message,
      code: issue.code,
    })),
  );
}

export async function createSequence(
  input: CreateSequenceInput,
  store: SequenceStore = sequenceStore(),
): Promise<SequenceRecord> {
  const { createdBy, ...rest } = input;
  const parsed = parse(createSequenceSchema, rest);
  return store.create({ ...parsed, createdBy: createdBy ?? null });
}

/**
 * `purpose` is immutable. Flipping a running transactional sequence to
 * marketing would retroactively require consent from everyone already enrolled,
 * and flipping the other way would launder a marketing sequence past the gate.
 * Changing the purpose means creating a new sequence.
 */
export async function updateSequence(
  id: string,
  patch: unknown,
  store: SequenceStore = sequenceStore(),
): Promise<SequenceRecord | null> {
  const parsed = parse(updateSequenceSchema, patch);
  if (Object.keys(parsed).length === 0) return store.findById(id);
  return store.update(id, parsed);
}

export async function getSequence(
  id: string,
  store: SequenceStore = sequenceStore(),
): Promise<SequenceRecord | null> {
  return store.findById(id);
}

export async function listSequences(
  filter: SequenceListFilter,
  store: SequenceStore = sequenceStore(),
): Promise<SequenceListResult> {
  return store.list(filter);
}

/**
 * Enrollments are deliberately left alone.
 *
 * Disabling is an operator saying "stop sending for now", not "destroy the
 * record of who was in this". The scheduler refuses to send for a disabled
 * sequence (see scheduler.ts), so the pause is complete without deleting
 * anything — and an operator who disabled the wrong sequence loses nothing by
 * re-enabling it.
 */
export async function setEnabled(
  id: string,
  enabled: boolean,
  store: SequenceStore = sequenceStore(),
): Promise<SequenceRecord | null> {
  return store.update(id, { enabled });
}

/**
 * Deleting the sequence does NOT delete its enrollments or its send ledger.
 * The ledger is the evidence of what was actually sent to whom; dropping it
 * because someone tidied up a template would make past sends unexplainable.
 * The scheduler stops any orphaned enrollment the first time it comes due.
 */
export async function deleteSequence(
  id: string,
  store: SequenceStore = sequenceStore(),
): Promise<boolean> {
  return store.remove(id);
}

/** Standalone validation, for a caller that wants the errors without a write. */
export function validateSteps(steps: unknown): SequenceStep[] {
  return parse(sequenceStepsSchema, steps);
}

export function serializeSequence(record: SequenceRecord): Record<string, unknown> {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    steps: record.steps,
    stepCount: record.steps.length,
    enabled: record.enabled,
    purpose: record.purpose,
    createdBy: record.createdBy,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function serializeSequences(records: readonly SequenceRecord[]): Record<string, unknown>[] {
  return records.map(serializeSequence);
}
