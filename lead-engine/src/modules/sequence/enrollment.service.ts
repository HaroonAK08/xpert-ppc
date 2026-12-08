import mongoose from 'mongoose';
import type {
  DenyReason,
  Eligibility,
  EmailPurpose,
  EnrollmentStatus,
  UnenrollReason,
} from '../../contracts';
import { logger } from '../../infra/logger';
import { record as recordActivity } from '../activity';
import { Lead } from '../lead';
import { checkEligibility as realCheckEligibility, type EligibilityLead } from '../mail';
import { SequenceEnrollment, type SequenceEnrollmentAttrs } from './enrollment.model';
import { SequenceSend } from './send.model';
import {
  computeNextSendAt,
  sequenceStore,
  type SequenceRecord,
  type SequenceStore,
} from './sequence.service';

/** Mongo's duplicate-key code. The unique index is what actually enforces this. */
const DUPLICATE_KEY_ERROR = 11000;

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === DUPLICATE_KEY_ERROR;
}

/* ------------------------------------------------------------------ *
 * Records
 * ------------------------------------------------------------------ */

export type EnrollmentRecord = {
  id: string;
  sequenceId: string;
  leadId: string;
  currentStep: number;
  status: EnrollmentStatus;
  nextSendAt: Date | null;
  lastSentAt: Date | null;
  lockedUntil: Date | null;
  lockedBy: string | null;
  stoppedReason: UnenrollReason | null;
  attempts: number;
  createdAt: Date;
  updatedAt: Date;
};

export type EnrollmentListFilter = {
  sequenceId?: string | undefined;
  leadId?: string | undefined;
  status?: EnrollmentStatus | undefined;
  page: number;
  pageSize: number;
};

export type EnrollmentListResult = {
  items: EnrollmentRecord[];
  total: number;
  page: number;
  pageSize: number;
};

type EnrollmentLean = SequenceEnrollmentAttrs & { _id: mongoose.Types.ObjectId };

export function toEnrollmentRecord(document: EnrollmentLean): EnrollmentRecord {
  return {
    id: document._id.toString(),
    sequenceId: document.sequenceId.toString(),
    leadId: document.leadId.toString(),
    currentStep: document.currentStep ?? 0,
    status: document.status,
    nextSendAt: document.nextSendAt ?? null,
    lastSentAt: document.lastSentAt ?? null,
    lockedUntil: document.lockedUntil ?? null,
    lockedBy: document.lockedBy ?? null,
    stoppedReason: document.stoppedReason ?? null,
    attempts: document.attempts ?? 0,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  };
}

/* ------------------------------------------------------------------ *
 * The store port
 * ------------------------------------------------------------------ */

export type NewEnrollment = {
  sequenceId: string;
  leadId: string;
  nextSendAt: Date;
};

export interface EnrollmentStore {
  /**
   * Inserts, or reports the row that already exists. `created:false` is the
   * idempotent path, not an error — the caller asked for the lead to be in the
   * sequence, and it is.
   */
  insertIfAbsent(input: NewEnrollment): Promise<{ record: EnrollmentRecord; created: boolean }>;
  /** Resets an existing enrollment to step 0 and makes it active again. */
  restart(input: NewEnrollment): Promise<EnrollmentRecord>;
  findById(id: string): Promise<EnrollmentRecord | null>;
  findByPair(sequenceId: string, leadId: string): Promise<EnrollmentRecord | null>;
  update(id: string, patch: Partial<SequenceEnrollmentAttrs>): Promise<EnrollmentRecord | null>;
  list(filter: EnrollmentListFilter): Promise<EnrollmentListResult>;
  /** Every active or paused enrollment for one lead, stopped in one write. */
  stopAllForLead(leadId: string, reason: UnenrollReason): Promise<EnrollmentRecord[]>;
}

export function createMongoEnrollmentStore(): EnrollmentStore {
  const objectId = (value: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(value);

  return {
    async insertIfAbsent(input) {
      try {
        const created = await SequenceEnrollment.create({
          sequenceId: objectId(input.sequenceId),
          leadId: objectId(input.leadId),
          currentStep: 0,
          status: 'active',
          nextSendAt: input.nextSendAt,
          lastSentAt: null,
          lockedUntil: null,
          lockedBy: null,
          stoppedReason: null,
          attempts: 0,
        });
        return { record: toEnrollmentRecord(created.toObject() as EnrollmentLean), created: true };
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        // The unique index did its job: someone else enrolled this lead first.
        const existing = await SequenceEnrollment.findOne({
          sequenceId: objectId(input.sequenceId),
          leadId: objectId(input.leadId),
        })
          .lean<EnrollmentLean>()
          .exec();
        if (!existing) throw error;
        return { record: toEnrollmentRecord(existing), created: false };
      }
    },

    async restart(input) {
      const updated = await SequenceEnrollment.findOneAndUpdate(
        { sequenceId: objectId(input.sequenceId), leadId: objectId(input.leadId) },
        {
          $set: {
            currentStep: 0,
            status: 'active',
            nextSendAt: input.nextSendAt,
            stoppedReason: null,
            attempts: 0,
            lockedUntil: null,
            lockedBy: null,
          },
          $setOnInsert: { lastSentAt: null },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      )
        .lean<EnrollmentLean>()
        .exec();
      // `new: true` with upsert always returns a document.
      if (!updated) throw new Error('restart() produced no enrollment — upsert contract broken.');
      return toEnrollmentRecord(updated);
    },

    async findById(id) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const found = await SequenceEnrollment.findById(id).lean<EnrollmentLean>().exec();
      return found ? toEnrollmentRecord(found) : null;
    },

    async findByPair(sequenceId, leadId) {
      if (!mongoose.Types.ObjectId.isValid(sequenceId) || !mongoose.Types.ObjectId.isValid(leadId)) return null;
      const found = await SequenceEnrollment.findOne({
        sequenceId: objectId(sequenceId),
        leadId: objectId(leadId),
      })
        .lean<EnrollmentLean>()
        .exec();
      return found ? toEnrollmentRecord(found) : null;
    },

    async update(id, patch) {
      if (!mongoose.Types.ObjectId.isValid(id)) return null;
      const updated = await SequenceEnrollment.findByIdAndUpdate(id, { $set: patch }, { new: true })
        .lean<EnrollmentLean>()
        .exec();
      return updated ? toEnrollmentRecord(updated) : null;
    },

    async list(filter) {
      const query: mongoose.FilterQuery<SequenceEnrollmentAttrs> = {};
      if (filter.sequenceId && mongoose.Types.ObjectId.isValid(filter.sequenceId)) {
        query.sequenceId = objectId(filter.sequenceId);
      }
      if (filter.leadId && mongoose.Types.ObjectId.isValid(filter.leadId)) {
        query.leadId = objectId(filter.leadId);
      }
      if (filter.status) query.status = filter.status;

      const [items, total] = await Promise.all([
        SequenceEnrollment.find(query)
          .sort({ createdAt: -1, _id: -1 })
          .skip((filter.page - 1) * filter.pageSize)
          .limit(filter.pageSize)
          .lean<EnrollmentLean[]>()
          .exec(),
        SequenceEnrollment.countDocuments(query).exec(),
      ]);

      return { items: items.map(toEnrollmentRecord), total, page: filter.page, pageSize: filter.pageSize };
    },

    async stopAllForLead(leadId, reason) {
      if (!mongoose.Types.ObjectId.isValid(leadId)) return [];
      const filter = { leadId: objectId(leadId), status: { $in: ['active', 'paused'] } };
      // Read first: the caller needs the list for the audit entries, and after
      // the update the rows no longer match the filter.
      const affected = await SequenceEnrollment.find(filter).lean<EnrollmentLean[]>().exec();
      if (affected.length === 0) return [];

      await SequenceEnrollment.updateMany(filter, {
        $set: { status: 'stopped', stoppedReason: reason, nextSendAt: null, lockedUntil: null, lockedBy: null },
      }).exec();

      return affected.map(toEnrollmentRecord);
    },
  };
}

let defaultEnrollmentStore: EnrollmentStore | null = null;

export function enrollmentStore(): EnrollmentStore {
  if (!defaultEnrollmentStore) defaultEnrollmentStore = createMongoEnrollmentStore();
  return defaultEnrollmentStore;
}

export function setEnrollmentStore(store: EnrollmentStore | null): void {
  defaultEnrollmentStore = store;
}

/* ------------------------------------------------------------------ *
 * enroll()
 * ------------------------------------------------------------------ */

export const ENROLL_FAILURE_REASONS = [
  'sequence_not_found',
  'lead_not_found',
  'no_steps',
  'already_enrolled',
  'sequence_disabled',
  'not_eligible',
] as const;
export type EnrollFailureReason = (typeof ENROLL_FAILURE_REASONS)[number];

export type EnrollResult =
  | { ok: true; enrollment: EnrollmentRecord; created: boolean }
  | { ok: false; reason: EnrollFailureReason; denyReason?: DenyReason };

export type EnrollOptions = {
  /** Restart a stopped or completed enrollment instead of reporting a conflict. */
  force?: boolean | undefined;
  actorType?: 'user' | 'system' | 'automation' | 'api' | undefined;
  actorName?: string | undefined;
  actorId?: string | null | undefined;
  correlationId?: string | null | undefined;
};

/**
 * Everything `enroll` touches, injectable. The enrollment rules are the part of
 * this module most worth testing without a database, and this is what makes it
 * possible.
 */
export type EnrollDeps = {
  sequences: Pick<SequenceStore, 'findById'>;
  enrollments: EnrollmentStore;
  loadLead: (leadId: string) => Promise<EligibilityLead | null>;
  checkEligibility: (input: { lead: EligibilityLead | null; purpose: EmailPurpose }) => Promise<Eligibility>;
  record: typeof recordActivity;
  now: () => Date;
};

async function loadLeadForGate(leadId: string): Promise<EligibilityLead | null> {
  if (!mongoose.Types.ObjectId.isValid(leadId)) return null;
  const lead = await Lead.findById(leadId).select('email emailStatus consent').lean().exec();
  if (!lead) return null;
  return {
    id: lead._id.toString(),
    email: lead.email,
    emailStatus: lead.emailStatus,
    consent: lead.consent,
  };
}

export function defaultEnrollDeps(): EnrollDeps {
  return {
    sequences: sequenceStore(),
    enrollments: enrollmentStore(),
    loadLead: loadLeadForGate,
    checkEligibility: (input) => realCheckEligibility(input),
    record: recordActivity,
    now: () => new Date(),
  };
}

/**
 * Enrolls a lead, idempotently.
 *
 * The eligibility gate runs BEFORE the row is written. Enrolling someone who
 * has unsubscribed produces an enrollment that can only ever be skipped, and a
 * marketing sequence full of leads it is not allowed to mail is a reporting
 * lie. The same gate runs again at send time — this check is the early refusal,
 * not the guarantee. See scheduler.ts.
 */
export async function enroll(
  sequenceId: string,
  leadId: string,
  options: EnrollOptions = {},
  deps: EnrollDeps = defaultEnrollDeps(),
): Promise<EnrollResult> {
  const sequence = await deps.sequences.findById(sequenceId);
  if (!sequence) return { ok: false, reason: 'sequence_not_found' };
  if (!sequence.enabled) return { ok: false, reason: 'sequence_disabled' };

  const firstStep = sequence.steps[0];
  if (!firstStep) return { ok: false, reason: 'no_steps' };

  const lead = await deps.loadLead(leadId);
  if (!lead) return { ok: false, reason: 'lead_not_found' };

  const eligibility = await deps.checkEligibility({ lead, purpose: sequence.purpose });
  if (!eligibility.allowed) {
    // Recorded, not just returned: "why is this lead not in the welcome
    // sequence" has to be answerable from their own timeline.
    await deps.record({
      leadId,
      action: 'email_suppressed',
      actorType: 'sequence',
      actorName: sequence.name,
      correlationId: options.correlationId ?? null,
      metadata: {
        stage: 'enrollment',
        sequenceId: sequence.id,
        purpose: sequence.purpose,
        reason: eligibility.reason,
      },
    });
    return { ok: false, reason: 'not_eligible', denyReason: eligibility.reason };
  }

  const nextSendAt = computeNextSendAt(firstStep.delayHours, deps.now());

  if (options.force) {
    const restarted = await deps.enrollments.restart({ sequenceId: sequence.id, leadId, nextSendAt });
    await recordEnrolled(deps, sequence, restarted, options, true);
    return { ok: true, enrollment: restarted, created: true };
  }

  const { record: enrollment, created } = await deps.enrollments.insertIfAbsent({
    sequenceId: sequence.id,
    leadId,
    nextSendAt,
  });

  if (!created) return { ok: false, reason: 'already_enrolled' };

  await recordEnrolled(deps, sequence, enrollment, options, false);
  return { ok: true, enrollment, created: true };
}

async function recordEnrolled(
  deps: EnrollDeps,
  sequence: SequenceRecord,
  enrollment: EnrollmentRecord,
  options: EnrollOptions,
  restarted: boolean,
): Promise<void> {
  await deps.record({
    leadId: enrollment.leadId,
    action: 'sequence_enrolled',
    actorType: options.actorType ?? 'system',
    actorName: options.actorName ?? sequence.name,
    actorId: options.actorId ?? null,
    correlationId: options.correlationId ?? null,
    metadata: {
      sequenceId: sequence.id,
      sequenceName: sequence.name,
      purpose: sequence.purpose,
      enrollmentId: enrollment.id,
      steps: sequence.steps.length,
      nextSendAt: enrollment.nextSendAt,
      restarted,
    },
  });
}

/* ------------------------------------------------------------------ *
 * Lifecycle
 * ------------------------------------------------------------------ */

export async function unenroll(
  enrollmentId: string,
  reason: UnenrollReason,
  options: EnrollOptions = {},
  store: EnrollmentStore = enrollmentStore(),
): Promise<EnrollmentRecord | null> {
  const stopped = await store.update(enrollmentId, {
    status: 'stopped',
    stoppedReason: reason,
    nextSendAt: null,
    lockedUntil: null,
    lockedBy: null,
  });
  if (!stopped) return null;

  await recordActivity({
    leadId: stopped.leadId,
    action: 'sequence_unenrolled',
    actorType: options.actorType ?? 'system',
    actorName: options.actorName ?? 'Sequence',
    actorId: options.actorId ?? null,
    correlationId: options.correlationId ?? null,
    metadata: {
      sequenceId: stopped.sequenceId,
      enrollmentId: stopped.id,
      reason,
      stoppedAtStep: stopped.currentStep,
    },
  });

  return stopped;
}

/** Pausing keeps `nextSendAt` as a record of when it would have fired. */
export async function pause(
  enrollmentId: string,
  store: EnrollmentStore = enrollmentStore(),
): Promise<EnrollmentRecord | null> {
  return store.update(enrollmentId, { status: 'paused', lockedUntil: null, lockedBy: null });
}

/**
 * Resuming recomputes `nextSendAt` from NOW, not from the stored value.
 *
 * A sequence paused for three weeks would otherwise fire every overdue step in
 * one sweep the moment it resumed — three emails in a minute to someone who has
 * heard nothing for a month.
 */
export async function resume(
  enrollmentId: string,
  store: EnrollmentStore = enrollmentStore(),
  sequences: Pick<SequenceStore, 'findById'> = sequenceStore(),
  now: Date = new Date(),
): Promise<EnrollmentRecord | null> {
  const existing = await store.findById(enrollmentId);
  if (!existing) return null;

  const sequence = await sequences.findById(existing.sequenceId);
  const step = sequence?.steps[existing.currentStep];
  if (!step) {
    // Nothing left to send: the sequence is gone, or the lead is past the end.
    return store.update(enrollmentId, { status: 'completed', nextSendAt: null });
  }

  return store.update(enrollmentId, {
    status: 'active',
    nextSendAt: computeNextSendAt(step.delayHours, now),
    lockedUntil: null,
    lockedBy: null,
  });
}

/**
 * Used when a lead unsubscribes: one write stops every sequence they are in.
 * Leaving one running would mean a person who clicked unsubscribe still gets
 * day four of something else.
 */
export async function unenrollLeadFromAll(
  leadId: string,
  reason: UnenrollReason,
  store: EnrollmentStore = enrollmentStore(),
): Promise<number> {
  const stopped = await store.stopAllForLead(leadId, reason);

  for (const enrollment of stopped) {
    await recordActivity({
      leadId,
      action: 'sequence_unenrolled',
      actorType: 'system',
      actorName: 'Sequence',
      metadata: {
        sequenceId: enrollment.sequenceId,
        enrollmentId: enrollment.id,
        reason,
        stoppedAtStep: enrollment.currentStep,
        bulk: true,
      },
    });
  }

  if (stopped.length > 0) {
    logger.info({ leadId, reason, stopped: stopped.length }, 'lead removed from every sequence');
  }
  return stopped.length;
}

export async function getEnrollment(
  enrollmentId: string,
  store: EnrollmentStore = enrollmentStore(),
): Promise<EnrollmentRecord | null> {
  return store.findById(enrollmentId);
}

export async function listEnrollments(
  filter: EnrollmentListFilter,
  store: EnrollmentStore = enrollmentStore(),
): Promise<EnrollmentListResult> {
  return store.list(filter);
}

/* ------------------------------------------------------------------ *
 * Stats
 * ------------------------------------------------------------------ */

export type SequenceStats = {
  sequenceId: string;
  enrollments: Record<EnrollmentStatus, number> & { total: number };
  sends: Record<string, number> & { total: number };
};

/**
 * Every status is present and zeroed, so a dashboard can render the row without
 * knowing which ones happen to exist in the data today.
 */
export async function sequenceStats(sequenceId: string): Promise<SequenceStats> {
  const enrollments: Record<EnrollmentStatus, number> & { total: number } = {
    active: 0,
    paused: 0,
    completed: 0,
    stopped: 0,
    total: 0,
  };
  const sends: Record<string, number> & { total: number } = {
    claimed: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    total: 0,
  };

  if (!mongoose.Types.ObjectId.isValid(sequenceId)) return { sequenceId, enrollments, sends };
  const id = new mongoose.Types.ObjectId(sequenceId);

  const [enrollmentRows, sendRows] = await Promise.all([
    SequenceEnrollment.aggregate<{ _id: EnrollmentStatus; count: number }>([
      { $match: { sequenceId: id } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).exec(),
    SequenceSend.aggregate<{ _id: string; count: number }>([
      { $match: { sequenceId: id } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).exec(),
  ]);

  for (const row of enrollmentRows) {
    if (Object.prototype.hasOwnProperty.call(enrollments, row._id)) enrollments[row._id] = row.count;
    enrollments.total += row.count;
  }
  for (const row of sendRows) {
    if (Object.prototype.hasOwnProperty.call(sends, row._id)) sends[row._id] = row.count;
    sends.total += row.count;
  }

  return { sequenceId, enrollments, sends };
}

export function serializeEnrollment(record: EnrollmentRecord): Record<string, unknown> {
  return {
    id: record.id,
    sequenceId: record.sequenceId,
    leadId: record.leadId,
    currentStep: record.currentStep,
    status: record.status,
    nextSendAt: record.nextSendAt,
    lastSentAt: record.lastSentAt,
    stoppedReason: record.stoppedReason,
    attempts: record.attempts,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function serializeEnrollments(records: readonly EnrollmentRecord[]): Record<string, unknown>[] {
  return records.map(serializeEnrollment);
}
