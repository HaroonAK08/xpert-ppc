import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import {
  backoffMs,
  type DenyReason,
  type EmailPurpose,
  type JobQueue,
  type MailProvider,
  type SequenceStep,
  type UnenrollReason,
} from '../../contracts';
import { env } from '../../config/env';
import { logger } from '../../infra/logger';
import { record } from '../activity';
import { Lead } from '../lead';
import {
  checkEligibility,
  sendToLead,
  signUnsubscribeToken,
  type EligibilityDeps,
  type EligibilityLead,
} from '../mail';
import { Sequence } from './sequence.model';
import { SequenceEnrollment, type SequenceEnrollmentAttrs } from './enrollment.model';
import { SequenceSend } from './send.model';
import { isTerminalDenyReason, unenrollReasonForDeny } from './sequence.service';

/**
 * THE SCHEDULER.
 *
 * Claim, then record, then send — in that order and never reordered. Every
 * reordering of those three has a failure mode that sends a stranger the same
 * email twice, and the only one that does not is this one:
 *
 *   1. ATOMIC CLAIM. One `findOneAndUpdate` selects a due enrollment and stamps
 *      a lease on it. Two workers polling in the same millisecond cannot both
 *      take it, because the match and the write are a single server-side
 *      operation. A find-then-update leaves exactly the gap that duplicates a
 *      send.
 *   2. LEDGER FIRST. A `sequence_sends` row for (enrollment, step) is INSERTED
 *      before the provider is called. The unique index means a retry after a
 *      crash collides instead of sending again. Recording after the send makes
 *      the opposite trade: invisible crashes, duplicated email.
 *   3. GATE AT SEND TIME. `checkEligibility` runs here, not at enrollment —
 *      someone can unsubscribe on day two of a seven-day sequence, and an
 *      enrollment-time decision would not notice.
 *
 * Every exit path releases the lease (try/finally). A lease that is never
 * released strands the enrollment until it expires; a lease released too early
 * invites a second worker in mid-send.
 */

/**
 * How long a claim is held. Sized the same way the queue's is: comfortably
 * above the slowest thing a step does (an SMTP send, seconds, with a ~30s
 * timeout) while bounding how long a crashed worker's enrollment sits idle.
 */
export const STEP_LEASE_MS = 120_000;

/**
 * Consecutive provider failures before the enrollment gives up. Matches
 * `DEFAULT_MAX_ATTEMPTS` in the queue contract so the two retry budgets do not
 * drift apart.
 */
export const MAX_STEP_ATTEMPTS = 5;

const MAX_ERROR_LENGTH = 2000;
const DUPLICATE_KEY_ERROR = 11000;

export type SweepResult = {
  claimed: number;
  sent: number;
  denied: number;
  failed: number;
};

export type SchedulerOptions = {
  /** Identifies the lease holder. Defaults to pid + a random suffix. */
  workerId?: string | undefined;
  leaseMs?: number | undefined;
  /** Injectable clock, so a test does not have to wait out a real delay. */
  now?: (() => Date) | undefined;
  /** Test and wiring seams, threaded through to the gate and the mailer. */
  eligibilityDeps?: EligibilityDeps | undefined;
  provider?: MailProvider | undefined;
};

type EnrollmentLean = SequenceEnrollmentAttrs & { _id: mongoose.Types.ObjectId };

/** What one claimed enrollment turned into. Drives the counters. */
type StepOutcome = 'sent' | 'denied' | 'failed' | 'skipped';

const DEFAULT_WORKER_ID = `${process.pid}-${randomUUID().slice(0, 8)}`;

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === DUPLICATE_KEY_ERROR;
}

function describe(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, MAX_ERROR_LENGTH);
}

/**
 * The exactly-once guarantee IS the unique index on (enrollmentId, stepIndex),
 * and index builds are asynchronous. Nothing may rely on it before it exists.
 * `Model.init()` caches its promise, so calling this on every sweep is cheap.
 */
export async function ensureSequenceIndexes(): Promise<void> {
  await Promise.all([Sequence.init(), SequenceEnrollment.init(), SequenceSend.init()]);
}

/**
 * The unsubscribe link for this lead. Exactly `API_PUBLIC_URL` plus the signed
 * token — the same composition `buildUnsubscribeUrl` performs, written out here
 * because the sequence path must never be able to send without one.
 */
function unsubscribeUrlFor(leadId: string): string {
  const base = env.API_PUBLIC_URL.replace(/\/+$/, '');
  return `${base}/unsubscribe/${encodeURIComponent(leadId)}?token=${signUnsubscribeToken(leadId)}`;
}

async function loadLead(leadId: mongoose.Types.ObjectId): Promise<EligibilityLead | null> {
  const lead = await Lead.findById(leadId).select('email emailStatus consent').lean().exec();
  if (!lead) return null;
  return {
    id: lead._id.toString(),
    email: lead.email,
    emailStatus: lead.emailStatus,
    consent: lead.consent,
  };
}

/* ------------------------------------------------------------------ *
 * Claim / release
 * ------------------------------------------------------------------ */

/**
 * The atomic, lease-based claim. `$or` on `lockedUntil` is what makes a crashed
 * worker's enrollment recoverable: a lease in the past is as good as no lease.
 */
async function claimDueEnrollment(
  now: Date,
  workerId: string,
  leaseMs: number,
): Promise<EnrollmentLean | null> {
  return SequenceEnrollment.findOneAndUpdate(
    {
      status: 'active',
      nextSendAt: { $lte: now },
      $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }],
    },
    { $set: { lockedUntil: new Date(now.getTime() + leaseMs), lockedBy: workerId } },
    // Oldest due first, so a backlog drains in the order it accumulated.
    { sort: { nextSendAt: 1, _id: 1 }, returnDocument: 'after' },
  )
    .lean<EnrollmentLean>()
    .exec();
}

/**
 * Clears only the lease fields, and only if this worker still holds them. It
 * cannot resurrect an enrollment that the step just stopped or completed.
 */
async function releaseLock(enrollmentId: mongoose.Types.ObjectId, workerId: string): Promise<void> {
  await SequenceEnrollment.updateOne(
    { _id: enrollmentId, lockedBy: workerId },
    { $set: { lockedUntil: null, lockedBy: null } },
  ).exec();
}

/* ------------------------------------------------------------------ *
 * State transitions
 * ------------------------------------------------------------------ */

async function stopEnrollment(
  enrollment: EnrollmentLean,
  reason: UnenrollReason,
  metadata: Record<string, unknown>,
): Promise<void> {
  await SequenceEnrollment.updateOne(
    { _id: enrollment._id },
    { $set: { status: 'stopped', stoppedReason: reason, nextSendAt: null } },
  ).exec();

  await record({
    leadId: enrollment.leadId,
    action: 'sequence_unenrolled',
    actorType: 'sequence',
    actorName: 'Sequence scheduler',
    metadata: {
      sequenceId: enrollment.sequenceId.toString(),
      enrollmentId: enrollment._id.toString(),
      reason,
      stoppedAtStep: enrollment.currentStep,
      ...metadata,
    },
  });
}

/**
 * Moves to the next step, or completes. `sent` distinguishes a step that
 * actually went out (which stamps `lastSentAt`) from one that was skipped.
 */
async function advance(
  enrollment: EnrollmentLean,
  steps: readonly SequenceStep[],
  now: Date,
  sent: boolean,
): Promise<void> {
  const nextIndex = enrollment.currentStep + 1;
  // noUncheckedIndexedAccess: absence here is the "no step left" signal, which
  // is the whole completion condition — it must be a guard, not an assertion.
  const nextStep = steps[nextIndex];

  if (!nextStep) {
    await SequenceEnrollment.updateOne(
      { _id: enrollment._id },
      {
        $set: {
          currentStep: nextIndex,
          status: 'completed',
          nextSendAt: null,
          attempts: 0,
          ...(sent ? { lastSentAt: now } : {}),
        },
      },
    ).exec();
    return;
  }

  await SequenceEnrollment.updateOne(
    { _id: enrollment._id },
    {
      $set: {
        currentStep: nextIndex,
        nextSendAt: new Date(now.getTime() + Math.max(0, nextStep.delayHours) * 3_600_000),
        // A fresh step starts with a fresh retry budget.
        attempts: 0,
        ...(sent ? { lastSentAt: now } : {}),
      },
    },
  ).exec();
}

/* ------------------------------------------------------------------ *
 * The ledger
 * ------------------------------------------------------------------ */

type LedgerClaim =
  | { kind: 'claimed'; sendId: mongoose.Types.ObjectId }
  /** This step is already accounted for. Advance, do NOT send. */
  | { kind: 'already_handled' };

/**
 * Inserts the ledger row that makes the send exactly-once, BEFORE the provider
 * is touched.
 *
 * A duplicate key means a row for this (enrollment, step) already exists, and
 * what to do depends on what it says:
 *
 *  - `failed` — the provider explicitly told us it did not deliver. Reusing the
 *    row and retrying is safe, and is what makes the backoff path work at all.
 *  - `sent` / `skipped` — settled. Nothing more to do.
 *  - `claimed` — a worker died between the insert and the provider's answer, so
 *    whether the mail went out is unknowable. Fail closed: do not send. A
 *    duplicate email cannot be recalled; a missing one can be re-sent by hand.
 */
async function claimLedgerRow(enrollment: EnrollmentLean, stepIndex: number): Promise<LedgerClaim> {
  try {
    const created = await SequenceSend.create({
      enrollmentId: enrollment._id,
      leadId: enrollment.leadId,
      sequenceId: enrollment.sequenceId,
      stepIndex,
      status: 'claimed',
      providerMessageId: null,
      denyReason: null,
      error: null,
      sentAt: null,
    });
    return { kind: 'claimed', sendId: created._id };
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;

    const existing = await SequenceSend.findOne({ enrollmentId: enrollment._id, stepIndex })
      .select('_id status')
      .lean()
      .exec();

    if (existing?.status === 'failed') {
      await SequenceSend.updateOne({ _id: existing._id }, { $set: { status: 'claimed', error: null } }).exec();
      return { kind: 'claimed', sendId: existing._id };
    }

    logger.warn(
      {
        enrollmentId: enrollment._id.toString(),
        stepIndex,
        existingStatus: existing?.status ?? 'missing',
      },
      'sequence step already has a ledger row — advancing without sending',
    );
    return { kind: 'already_handled' };
  }
}

/* ------------------------------------------------------------------ *
 * One step
 * ------------------------------------------------------------------ */

async function denied(
  enrollment: EnrollmentLean,
  sendId: mongoose.Types.ObjectId,
  stepIndex: number,
  reason: DenyReason,
  purpose: EmailPurpose,
  steps: readonly SequenceStep[],
  now: Date,
): Promise<StepOutcome> {
  await SequenceSend.updateOne({ _id: sendId }, { $set: { status: 'skipped', denyReason: reason } }).exec();

  await record({
    leadId: enrollment.leadId,
    action: 'email_suppressed',
    actorType: 'sequence',
    actorName: 'Sequence scheduler',
    metadata: {
      stage: 'send',
      sequenceId: enrollment.sequenceId.toString(),
      enrollmentId: enrollment._id.toString(),
      stepIndex,
      purpose,
      reason,
    },
  });

  if (isTerminalDenyReason(reason)) {
    await stopEnrollment(enrollment, unenrollReasonForDeny(reason), { denyReason: reason, stepIndex });
  } else {
    // Not terminal — a missing or malformed address may be corrected before the
    // next step. Advancing (rather than leaving nextSendAt in the past) is what
    // keeps a skipped step from being re-claimed on every single sweep.
    await advance(enrollment, steps, now, false);
  }

  return 'denied';
}

async function processClaimed(
  enrollment: EnrollmentLean,
  workerId: string,
  options: SchedulerOptions,
): Promise<StepOutcome> {
  const now = options.now?.() ?? new Date();
  const enrollmentId = enrollment._id.toString();

  try {
    /* 2. The sequence and the lead. Either being gone stops the enrollment —
     *    an enrollment pointing at nothing can never make progress. */
    const sequence = await Sequence.findById(enrollment.sequenceId).lean().exec();
    if (!sequence || !sequence.enabled) {
      // CONTRACT GAP: UNENROLL_REASONS has no value for "the sequence was
      // deleted", so both cases report 'sequence_disabled'. `deleted` in the
      // metadata is what distinguishes them on the timeline.
      await stopEnrollment(enrollment, 'sequence_disabled', { deleted: !sequence });
      return 'skipped';
    }

    const steps = sequence.steps as SequenceStep[];
    const stepIndex = enrollment.currentStep;
    const step = steps[stepIndex];
    if (!step) {
      // Past the end: nothing to send, so this is completion, not a failure.
      await SequenceEnrollment.updateOne(
        { _id: enrollment._id },
        { $set: { status: 'completed', nextSendAt: null } },
      ).exec();
      return 'skipped';
    }

    const lead = await loadLead(enrollment.leadId);
    if (!lead) {
      await stopEnrollment(enrollment, 'lead_deleted', { stepIndex });
      return 'skipped';
    }

    /* 3. LEDGER BEFORE PROVIDER. */
    const ledger = await claimLedgerRow(enrollment, stepIndex);
    if (ledger.kind === 'already_handled') {
      await advance(enrollment, steps, now, false);
      return 'skipped';
    }
    const { sendId } = ledger;

    /* 4. THE GATE, now — not at enrollment. */
    const eligibility = await checkEligibility(
      {
        lead,
        purpose: sequence.purpose,
        enrollmentActive: enrollment.status === 'active',
        sequenceEnabled: sequence.enabled,
      },
      options.eligibilityDeps,
    );

    if (!eligibility.allowed) {
      return await denied(enrollment, sendId, stepIndex, eligibility.reason, sequence.purpose, steps, now);
    }

    /* 5. Send. Through `sendToLead`, which runs the gate again and writes the
     *    email_sent / email_failed activity. The second gate run is deliberate:
     *    this module does not get a private path to the provider. */
    const result = await sendToLead({
      lead,
      subject: step.subject,
      body: step.body,
      purpose: sequence.purpose,
      unsubscribeUrl: unsubscribeUrlFor(lead.id),
      context: {
        actorType: 'sequence',
        actorName: sequence.name,
        correlationId: sendId.toString(),
        enrollmentActive: true,
        sequenceEnabled: true,
        alreadySent: false,
        provider: options.provider,
        eligibilityDeps: options.eligibilityDeps,
        metadata: {
          sequenceId: enrollment.sequenceId.toString(),
          enrollmentId,
          stepIndex,
        },
      },
    });

    if (result.status === 'denied') {
      // The gate changed its mind between our check and the mailer's. Rare, and
      // handled identically — the row must not be left 'claimed'.
      return await denied(enrollment, sendId, stepIndex, result.reason, sequence.purpose, steps, now);
    }

    if (result.status === 'sent') {
      /* 6. Settle the ledger, then advance. */
      await SequenceSend.updateOne(
        { _id: sendId },
        { $set: { status: 'sent', providerMessageId: result.messageId, sentAt: now, error: null } },
      ).exec();

      await record({
        leadId: enrollment.leadId,
        action: 'sequence_step_sent',
        actorType: 'sequence',
        actorName: sequence.name,
        correlationId: sendId.toString(),
        metadata: {
          sequenceId: enrollment.sequenceId.toString(),
          enrollmentId,
          stepIndex,
          subject: step.subject,
          purpose: sequence.purpose,
          provider: result.provider,
          messageId: result.messageId,
        },
      });

      await advance(enrollment, steps, now, true);
      return 'sent';
    }

    /* 7. Provider failure. The ledger says 'failed', which is what lets the
     *    retry reuse the row instead of colliding with it. */
    await SequenceSend.updateOne(
      { _id: sendId },
      { $set: { status: 'failed', error: result.reason.slice(0, MAX_ERROR_LENGTH) } },
    ).exec();

    const attempts = (enrollment.attempts ?? 0) + 1;

    if (attempts >= MAX_STEP_ATTEMPTS) {
      // CONTRACT GAP: UNENROLL_REASONS has no 'send_failed'. 'manual' is the
      // only honest stand-in — nothing about the lead caused this — and the
      // real cause stays on the ledger row and in this metadata.
      await SequenceEnrollment.updateOne({ _id: enrollment._id }, { $set: { attempts } }).exec();
      await stopEnrollment(enrollment, 'manual', {
        cause: 'send_failures_exhausted',
        attempts,
        stepIndex,
        lastError: result.reason,
      });
      logger.error(
        { enrollmentId, stepIndex, attempts, reason: result.reason },
        'sequence enrollment stopped after exhausting its send attempts',
      );
      return 'failed';
    }

    const retryAt = new Date(now.getTime() + backoffMs(attempts));
    await SequenceEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { attempts, nextSendAt: retryAt } },
    ).exec();
    logger.warn(
      { enrollmentId, stepIndex, attempts, retryAt, reason: result.reason },
      'sequence step failed; scheduled for retry',
    );
    return 'failed';
  } catch (error) {
    // An unexpected throw must not strand the enrollment. The lease is released
    // in `finally`, and the step is left due so the next sweep retries it.
    logger.error({ err: error, enrollmentId }, 'sequence step threw');
    await SequenceEnrollment.updateOne(
      { _id: enrollment._id },
      { $set: { nextSendAt: new Date(now.getTime() + backoffMs((enrollment.attempts ?? 0) + 1)) }, $inc: { attempts: 1 } },
    )
      .exec()
      .catch((writeError: unknown) => {
        logger.error({ err: writeError, enrollmentId }, 'could not record a thrown sequence step');
      });
    return 'failed';
  } finally {
    // EVERY exit path. A lease that outlives its step blocks the enrollment
    // until it expires, for no reason at all.
    await releaseLock(enrollment._id, workerId).catch((error: unknown) => {
      logger.error({ err: error, enrollmentId }, 'could not release a sequence lease; it will expire');
    });
  }
}

/* ------------------------------------------------------------------ *
 * The sweep
 * ------------------------------------------------------------------ */

/**
 * Claims and processes due steps until there are none left or `limit` is
 * reached. One at a time: steps send email, and a burst of parallel SMTP
 * sessions is how a sending reputation gets spent.
 */
export async function processDueSteps(
  limit: number = env.WORKER_BATCH_SIZE,
  options: SchedulerOptions = {},
): Promise<SweepResult> {
  await ensureSequenceIndexes();

  const workerId = options.workerId ?? DEFAULT_WORKER_ID;
  const leaseMs = options.leaseMs ?? STEP_LEASE_MS;
  const budget = Math.max(0, Math.trunc(limit));
  const result: SweepResult = { claimed: 0, sent: 0, denied: 0, failed: 0 };

  for (let processed = 0; processed < budget; processed += 1) {
    const now = options.now?.() ?? new Date();
    const enrollment = await claimDueEnrollment(now, workerId, leaseMs);
    if (!enrollment) break;

    result.claimed += 1;
    const outcome = await processClaimed(enrollment, workerId, options);
    if (outcome === 'sent') result.sent += 1;
    else if (outcome === 'denied') result.denied += 1;
    else if (outcome === 'failed') result.failed += 1;
  }

  if (result.claimed > 0) {
    logger.info({ workerId, ...result }, 'sequence sweep finished');
  }
  return result;
}

/**
 * Registers the timed half of the engine.
 *
 * Only `sweep_sequences` is registered. `send_sequence_step` exists in
 * JOB_NAMES but is deliberately left unhandled: a per-enrollment job would send
 * without going through the claim, which is precisely the guarantee this module
 * exists to provide. The sweep is the only way a step is sent.
 */
export function registerSequenceHandlers(queue: JobQueue): void {
  queue.process('sweep_sequences', async () => {
    const result = await processDueSteps();
    logger.debug(result, 'sweep_sequences handled');
  });
}
