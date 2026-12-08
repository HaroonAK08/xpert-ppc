import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MailProvider, OutboundEmail, SendResult, SequenceStep } from '../../src/contracts';
import { backoffMs } from '../../src/contracts';
import { setMailProvider } from '../../src/infra/mail';
import { LeadActivity } from '../../src/modules/activity';
import { Lead } from '../../src/modules/lead';
import { Suppression } from '../../src/modules/suppression';
import {
  MAX_STEP_ATTEMPTS,
  MS_PER_HOUR,
  Sequence,
  SequenceEnrollment,
  SequenceSend,
  enroll,
  ensureSequenceIndexes,
  processDueSteps,
  registerSequenceHandlers,
  sequenceStats,
  unenrollLeadFromAll,
} from '../../src/modules/sequence';

/**
 * The engine under real Mongo. The properties asserted here are the ones that
 * cannot be proven by reading the code: the atomic claim, the unique-index
 * guarantee, and the send-time consent recheck.
 *
 * No real email is ever sent — MAIL_DRIVER defaults to noop and every test
 * installs a counting fake provider over it.
 */

let memory: MongoMemoryServer;

/* ------------------------------------------------------------------ *
 * A provider that counts, and can be told to fail
 * ------------------------------------------------------------------ */

type FakeProvider = MailProvider & {
  calls: OutboundEmail[];
  /** Set to make every send report a retryable provider failure. */
  failWith: string | null;
};

function fakeProvider(): FakeProvider {
  const provider: FakeProvider = {
    name: 'fake',
    calls: [],
    failWith: null,
    isConfigured: () => true,
    async send(email: OutboundEmail): Promise<SendResult> {
      provider.calls.push(email);
      if (provider.failWith) {
        return { sent: false, reason: provider.failWith, retryable: true, provider: 'fake' };
      }
      return { sent: true, messageId: `fake-${provider.calls.length}`, provider: 'fake' };
    },
  };
  return provider;
}

let provider: FakeProvider;

/* ------------------------------------------------------------------ *
 * Fixtures
 * ------------------------------------------------------------------ */

const CONSENTED = {
  marketing: true,
  basis: 'explicit_checkbox',
  capturedAt: new Date('2026-01-01T00:00:00.000Z'),
  ip: '203.0.113.9',
  source: 'toolkit-form',
};

let emailCounter = 0;

async function makeLead(overrides: Record<string, unknown> = {}): Promise<string> {
  emailCounter += 1;
  const lead = await Lead.create({
    name: 'Ada Lovelace',
    email: `ada+${emailCounter}@acme.test`,
    source: 'website',
    emailStatus: 'active',
    ...overrides,
  });
  return lead._id.toString();
}

function steps(...delays: number[]): SequenceStep[] {
  return delays.map((delayHours, index) => ({
    delayHours,
    subject: `Step ${index}`,
    body: `This is step ${index}.`,
  }));
}

async function makeSequence(
  overrides: { purpose?: 'transactional' | 'marketing'; steps?: SequenceStep[]; enabled?: boolean } = {},
): Promise<string> {
  const sequence = await Sequence.create({
    name: 'Onboarding',
    description: '',
    purpose: overrides.purpose ?? 'transactional',
    steps: overrides.steps ?? steps(0, 24),
    enabled: overrides.enabled ?? true,
    createdBy: null,
  });
  return sequence._id.toString();
}

/** Brings the current step forward so the next sweep claims it. */
async function makeDue(enrollmentId: string): Promise<void> {
  await SequenceEnrollment.updateOne(
    { _id: new Types.ObjectId(enrollmentId) },
    { $set: { nextSendAt: new Date(Date.now() - 1000) } },
  ).exec();
}

async function readEnrollment(id: string) {
  const row = await SequenceEnrollment.findById(id).lean().exec();
  if (!row) throw new Error('enrollment vanished');
  return row;
}

async function enrollOrThrow(sequenceId: string, leadId: string): Promise<string> {
  const result = await enroll(sequenceId, leadId);
  if (!result.ok) throw new Error(`enroll failed: ${result.reason}`);
  return result.enrollment.id;
}

async function actionsFor(leadId: string): Promise<string[]> {
  const rows = await LeadActivity.find({ leadId: new Types.ObjectId(leadId) }).lean().exec();
  return rows.map((row) => row.action);
}

beforeAll(async () => {
  memory = await MongoMemoryServer.create();
  await mongoose.connect(memory.getUri(), { dbName: 'lead_engine_sequence_test' });
  // The exactly-once guarantee IS the unique index. Build it before relying on it.
  await ensureSequenceIndexes();
}, 120_000);

afterAll(async () => {
  setMailProvider(null);
  await mongoose.disconnect();
  await memory.stop();
});

beforeEach(async () => {
  await Promise.all([
    Sequence.collection.deleteMany({}),
    SequenceEnrollment.collection.deleteMany({}),
    SequenceSend.collection.deleteMany({}),
    Lead.collection.deleteMany({}),
    LeadActivity.collection.deleteMany({}),
    Suppression.collection.deleteMany({}),
  ]);
  provider = fakeProvider();
  setMailProvider(provider);
});

afterEach(() => {
  setMailProvider(null);
});

/* ------------------------------------------------------------------ *
 * 1. Happy path
 * ------------------------------------------------------------------ */

describe('the happy path', () => {
  it('enrolls, sends step 0, records it and schedules step 1', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 48) });
    const leadId = await makeLead();

    const enrollmentId = await enrollOrThrow(sequenceId, leadId);
    const before = Date.now();

    const result = await processDueSteps();
    expect(result).toEqual({ claimed: 1, sent: 1, denied: 0, failed: 0 });

    const sends = await SequenceSend.find({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(sends).toHaveLength(1);
    expect(sends[0]?.status).toBe('sent');
    expect(sends[0]?.stepIndex).toBe(0);
    expect(sends[0]?.providerMessageId).toBe('fake-1');
    expect(sends[0]?.sentAt).toBeInstanceOf(Date);
    expect(sends[0]?.denyReason).toBeNull();

    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.subject).toBe('Step 0');
    // A per-lead signed link, resolvable from inside a mail client.
    expect(provider.calls[0]?.unsubscribeUrl).toContain(`/unsubscribe/${leadId}?token=`);

    const actions = await actionsFor(leadId);
    expect(actions).toContain('sequence_enrolled');
    expect(actions).toContain('sequence_step_sent');
    expect(actions).toContain('email_sent');

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.currentStep).toBe(1);
    expect(enrollment.status).toBe('active');
    expect(enrollment.lastSentAt).toBeInstanceOf(Date);
    expect(enrollment.lockedUntil).toBeNull();
    expect(enrollment.lockedBy).toBeNull();
    // Scheduled from the NEXT step's delay, not the first one's.
    const scheduled = enrollment.nextSendAt?.getTime() ?? 0;
    expect(scheduled).toBeGreaterThanOrEqual(before + 48 * MS_PER_HOUR - 5_000);
    expect(scheduled).toBeLessThanOrEqual(Date.now() + 48 * MS_PER_HOUR + 5_000);
  });

  it('does not touch a step that is not due yet', async () => {
    const sequenceId = await makeSequence({ steps: steps(72) });
    const leadId = await makeLead();
    await enrollOrThrow(sequenceId, leadId);

    await expect(processDueSteps()).resolves.toEqual({ claimed: 0, sent: 0, denied: 0, failed: 0 });
    expect(provider.calls).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ *
 * 2. Exactly once, under concurrency
 * ------------------------------------------------------------------ */

describe('exactly-once', () => {
  it('two workers sweeping in parallel send one email, not two', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    const [a, b] = await Promise.all([
      processDueSteps(5, { workerId: 'worker-a' }),
      processDueSteps(5, { workerId: 'worker-b' }),
    ]);

    // Exactly one worker claimed it. Which one is irrelevant and non-deterministic.
    expect(a.claimed + b.claimed).toBe(1);
    expect(a.sent + b.sent).toBe(1);

    const sends = await SequenceSend.find({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(sends).toHaveLength(1);
    expect(sends[0]?.status).toBe('sent');

    expect(provider.calls).toHaveLength(1);

    const stepSent = await LeadActivity.countDocuments({
      leadId: new Types.ObjectId(leadId),
      action: 'sequence_step_sent',
    }).exec();
    expect(stepSent).toBe(1);
  });

  it('refuses a second ledger row for the same (enrollment, step)', async () => {
    const sequenceId = await makeSequence({ steps: steps(0) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);
    await processDueSteps();

    await expect(
      SequenceSend.create({
        enrollmentId: new Types.ObjectId(enrollmentId),
        leadId: new Types.ObjectId(leadId),
        sequenceId: new Types.ObjectId(sequenceId),
        stepIndex: 0,
        status: 'sent',
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('advances without sending when the ledger already holds a claimed row', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    // Exactly the state a worker that died mid-send leaves behind.
    await SequenceSend.create({
      enrollmentId: new Types.ObjectId(enrollmentId),
      leadId: new Types.ObjectId(leadId),
      sequenceId: new Types.ObjectId(sequenceId),
      stepIndex: 0,
      status: 'claimed',
    });

    await processDueSteps();

    expect(provider.calls).toHaveLength(0);
    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.currentStep).toBe(1);
  });
});

/* ------------------------------------------------------------------ *
 * 3. Unsubscribe mid-sequence
 * ------------------------------------------------------------------ */

describe('unsubscribing mid-sequence', () => {
  it('skips the next step and stops the enrollment', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    await processDueSteps();
    expect(provider.calls).toHaveLength(1);

    // Day two: they unsubscribe.
    await Lead.updateOne({ _id: new Types.ObjectId(leadId) }, { $set: { emailStatus: 'unsubscribed' } }).exec();
    await makeDue(enrollmentId);

    const result = await processDueSteps();
    expect(result).toEqual({ claimed: 1, sent: 0, denied: 1, failed: 0 });

    // Nothing more left the process.
    expect(provider.calls).toHaveLength(1);

    const skipped = await SequenceSend.findOne({
      enrollmentId: new Types.ObjectId(enrollmentId),
      stepIndex: 1,
    })
      .lean()
      .exec();
    expect(skipped?.status).toBe('skipped');
    expect(skipped?.denyReason).toBe('unsubscribed');

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('stopped');
    expect(enrollment.stoppedReason).toBe('unsubscribed');
    expect(enrollment.nextSendAt).toBeNull();
    expect(enrollment.lockedBy).toBeNull();

    const actions = await actionsFor(leadId);
    expect(actions).toContain('email_suppressed');
    expect(actions).toContain('sequence_unenrolled');
  });

  it('a suppressed address stops the enrollment even when the lead still looks active', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const lead = await Lead.create({ email: 'grace@acme.test', source: 'website' });
    const enrollmentId = await enrollOrThrow(sequenceId, lead._id.toString());

    await processDueSteps();
    await Suppression.create({ emailNormalized: 'grace@acme.test', reason: 'complaint', source: 'webhook' });
    await makeDue(enrollmentId);

    await processDueSteps();

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('stopped');
    expect(enrollment.stoppedReason).toBe('suppressed');
  });

  it('unenrollLeadFromAll stops every sequence the lead is in', async () => {
    const leadId = await makeLead();
    const first = await makeSequence({ steps: steps(1) });
    const second = await makeSequence({ steps: steps(1) });
    await enrollOrThrow(first, leadId);
    await enrollOrThrow(second, leadId);

    await expect(unenrollLeadFromAll(leadId, 'unsubscribed')).resolves.toBe(2);

    const rows = await SequenceEnrollment.find({ leadId: new Types.ObjectId(leadId) }).lean().exec();
    expect(rows.every((row) => row.status === 'stopped' && row.stoppedReason === 'unsubscribed')).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * 4 & 5. The purpose split
 * ------------------------------------------------------------------ */

describe('consent', () => {
  it('a marketing sequence refuses a lead without consent at ENROLLMENT', async () => {
    const sequenceId = await makeSequence({ purpose: 'marketing', steps: steps(0) });
    const leadId = await makeLead();

    const result = await enroll(sequenceId, leadId);

    expect(result).toEqual({ ok: false, reason: 'not_eligible', denyReason: 'no_consent' });
    expect(await SequenceEnrollment.countDocuments({})).toBe(0);
    expect(await actionsFor(leadId)).toContain('email_suppressed');
  });

  it('a marketing sequence refuses the same lead again at SEND time', async () => {
    const sequenceId = await makeSequence({ purpose: 'marketing', steps: steps(0, 24) });
    const leadId = await makeLead({ consent: CONSENTED });

    // Consented, so enrollment succeeds.
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    // Consent withdrawn between enrollment and the send.
    await Lead.updateOne(
      { _id: new Types.ObjectId(leadId) },
      { $set: { 'consent.marketing': false, 'consent.basis': 'none', 'consent.capturedAt': null } },
    ).exec();

    const result = await processDueSteps();
    expect(result.denied).toBe(1);
    expect(provider.calls).toHaveLength(0);

    const send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(send?.status).toBe('skipped');
    expect(send?.denyReason).toBe('no_consent');

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('stopped');
    expect(enrollment.stoppedReason).toBe('consent_revoked');
  });

  it('a marketing sequence DOES send to a lead with recorded consent', async () => {
    const sequenceId = await makeSequence({ purpose: 'marketing', steps: steps(0) });
    const leadId = await makeLead({ consent: CONSENTED });

    await enrollOrThrow(sequenceId, leadId);
    await expect(processDueSteps()).resolves.toMatchObject({ sent: 1 });

    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.unsubscribeUrl).toBeTruthy();
  });

  it('a TRANSACTIONAL sequence sends to a lead with no consent at all', async () => {
    const sequenceId = await makeSequence({ purpose: 'transactional', steps: steps(0) });
    const leadId = await makeLead();

    const lead = await Lead.findById(leadId).lean().exec();
    expect(lead?.consent?.marketing).toBe(false);
    expect(lead?.consent?.basis).toBe('none');

    await enrollOrThrow(sequenceId, leadId);
    await expect(processDueSteps()).resolves.toMatchObject({ sent: 1, denied: 0 });

    expect(provider.calls).toHaveLength(1);
    const send = await SequenceSend.findOne({}).lean().exec();
    expect(send?.status).toBe('sent');
  });
});

/* ------------------------------------------------------------------ *
 * 6. Double enrollment
 * ------------------------------------------------------------------ */

describe('enrollment idempotency', () => {
  it('the unique index makes a second enrollment impossible', async () => {
    const sequenceId = await makeSequence({ steps: steps(1) });
    const leadId = await makeLead();

    const first = await enroll(sequenceId, leadId);
    const second = await enroll(sequenceId, leadId);

    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, reason: 'already_enrolled' });
    expect(await SequenceEnrollment.countDocuments({})).toBe(1);

    await expect(
      SequenceEnrollment.create({
        sequenceId: new Types.ObjectId(sequenceId),
        leadId: new Types.ObjectId(leadId),
        status: 'active',
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('concurrent enrollment requests still produce exactly one enrollment', async () => {
    const sequenceId = await makeSequence({ steps: steps(1) });
    const leadId = await makeLead();

    const results = await Promise.all([
      enroll(sequenceId, leadId),
      enroll(sequenceId, leadId),
      enroll(sequenceId, leadId),
    ]);

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(await SequenceEnrollment.countDocuments({})).toBe(1);
  });
});

/* ------------------------------------------------------------------ *
 * 7. A disabled sequence
 * ------------------------------------------------------------------ */

describe('a disabled sequence', () => {
  it('stops its enrollments instead of sending, and does not delete them', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    await Sequence.updateOne({ _id: new Types.ObjectId(sequenceId) }, { $set: { enabled: false } }).exec();

    await processDueSteps();

    expect(provider.calls).toHaveLength(0);
    expect(await SequenceSend.countDocuments({})).toBe(0);

    // Stopped, NOT deleted — the record of who was enrolled survives.
    expect(await SequenceEnrollment.countDocuments({})).toBe(1);
    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('stopped');
    expect(enrollment.stoppedReason).toBe('sequence_disabled');
  });

  it('a deleted sequence stops its orphaned enrollment rather than throwing', async () => {
    const sequenceId = await makeSequence({ steps: steps(0) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    await Sequence.deleteOne({ _id: new Types.ObjectId(sequenceId) }).exec();
    await processDueSteps();

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('stopped');
    expect(enrollment.stoppedReason).toBe('sequence_disabled');
  });

  it('a deleted LEAD stops the enrollment with lead_deleted', async () => {
    const sequenceId = await makeSequence({ steps: steps(0) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    await Lead.deleteOne({ _id: new Types.ObjectId(leadId) }).exec();
    await processDueSteps();

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('stopped');
    expect(enrollment.stoppedReason).toBe('lead_deleted');
  });
});

/* ------------------------------------------------------------------ *
 * 8. Provider failure and backoff
 * ------------------------------------------------------------------ */

describe('provider failure', () => {
  it('records the failure, backs off, and keeps the enrollment active', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    provider.failWith = 'smtp connection refused';
    const before = Date.now();
    const result = await processDueSteps();

    expect(result).toEqual({ claimed: 1, sent: 0, denied: 0, failed: 1 });

    const send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(send?.status).toBe('failed');
    expect(send?.error).toBe('smtp connection refused');
    expect(send?.stepIndex).toBe(0);

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('active');
    expect(enrollment.attempts).toBe(1);
    // Still on step 0: a failed send does not consume the step.
    expect(enrollment.currentStep).toBe(0);
    expect(enrollment.nextSendAt?.getTime() ?? 0).toBeGreaterThanOrEqual(before + backoffMs(1) - 5_000);
    expect(enrollment.lockedBy).toBeNull();

    expect(await actionsFor(leadId)).toContain('email_failed');
  });

  it('retries the SAME step rather than skipping it, then stops after the budget', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    provider.failWith = 'smtp connection refused';

    for (let attempt = 1; attempt <= MAX_STEP_ATTEMPTS; attempt += 1) {
      await makeDue(enrollmentId);
      await processDueSteps();
    }

    // The failed ledger row is REUSED on each retry: one row, not five.
    expect(await SequenceSend.countDocuments({ enrollmentId: new Types.ObjectId(enrollmentId) })).toBe(1);
    expect(provider.calls).toHaveLength(MAX_STEP_ATTEMPTS);

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('stopped');
    expect(enrollment.attempts).toBe(MAX_STEP_ATTEMPTS);
    expect(enrollment.nextSendAt).toBeNull();
  });

  it('a recovered provider sends the step it previously failed', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    provider.failWith = 'temporary outage';
    await processDueSteps();

    provider.failWith = null;
    await makeDue(enrollmentId);
    await processDueSteps();

    const send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(send?.status).toBe('sent');
    expect(send?.stepIndex).toBe(0);

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.currentStep).toBe(1);
    expect(enrollment.attempts).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * 9. Lease recovery
 * ------------------------------------------------------------------ */

describe('lease recovery', () => {
  it('re-claims an enrollment whose worker died holding the lease', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    // The state a SIGKILLed worker leaves: a lease nobody will ever release.
    await SequenceEnrollment.updateOne(
      { _id: new Types.ObjectId(enrollmentId) },
      { $set: { lockedUntil: new Date(Date.now() - 60_000), lockedBy: 'dead-worker' } },
    ).exec();

    await expect(processDueSteps(5, { workerId: 'live-worker' })).resolves.toMatchObject({
      claimed: 1,
      sent: 1,
    });

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.lockedBy).toBeNull();
    expect(enrollment.lockedUntil).toBeNull();
  });

  it('a live lease held by another worker is not stolen', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    await SequenceEnrollment.updateOne(
      { _id: new Types.ObjectId(enrollmentId) },
      { $set: { lockedUntil: new Date(Date.now() + 120_000), lockedBy: 'busy-worker' } },
    ).exec();

    await expect(processDueSteps(5, { workerId: 'other-worker' })).resolves.toMatchObject({ claimed: 0 });
    expect(provider.calls).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ *
 * 10. Completion
 * ------------------------------------------------------------------ */

describe('completion', () => {
  it('completes the enrollment after the last step', async () => {
    const sequenceId = await makeSequence({ steps: steps(0) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    await processDueSteps();

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('completed');
    expect(enrollment.currentStep).toBe(1);
    expect(enrollment.nextSendAt).toBeNull();

    // Nothing further is claimable.
    await expect(processDueSteps()).resolves.toMatchObject({ claimed: 0 });
  });

  it('walks a three-step sequence to completion, one step per sweep', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24, 48) });
    const leadId = await makeLead();
    const enrollmentId = await enrollOrThrow(sequenceId, leadId);

    for (let step = 0; step < 3; step += 1) {
      await makeDue(enrollmentId);
      await processDueSteps();
    }

    expect(provider.calls.map((call) => call.subject)).toEqual(['Step 0', 'Step 1', 'Step 2']);

    const sends = await SequenceSend.find({ enrollmentId: new Types.ObjectId(enrollmentId) })
      .sort({ stepIndex: 1 })
      .lean()
      .exec();
    expect(sends.map((send) => send.stepIndex)).toEqual([0, 1, 2]);
    expect(sends.every((send) => send.status === 'sent')).toBe(true);

    const enrollment = await readEnrollment(enrollmentId);
    expect(enrollment.status).toBe('completed');
  });
});

/* ------------------------------------------------------------------ *
 * Stats and the queue handler
 * ------------------------------------------------------------------ */

describe('stats and wiring', () => {
  it('counts enrollments and sends by status, zeroes included', async () => {
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const sent = await makeLead();
    const stopped = await makeLead();

    await enrollOrThrow(sequenceId, sent);
    const stoppedEnrollment = await enrollOrThrow(sequenceId, stopped);
    // Both are due at step 0, so one sweep sends both.
    await processDueSteps();

    await Lead.updateOne({ _id: new Types.ObjectId(stopped) }, { $set: { emailStatus: 'bounced' } }).exec();
    await makeDue(stoppedEnrollment);
    await processDueSteps();

    const stats = await sequenceStats(sequenceId);
    expect(stats.enrollments).toMatchObject({ active: 1, stopped: 1, paused: 0, completed: 0, total: 2 });
    expect(stats.sends).toMatchObject({ sent: 2, skipped: 1, failed: 0, claimed: 0, total: 3 });
  });

  it('registerSequenceHandlers wires sweep_sequences to the sweep', async () => {
    const registered: string[] = [];
    let handler: (() => Promise<void>) | null = null;

    registerSequenceHandlers({
      enqueue: async () => 'job-id',
      process: (name, jobHandler) => {
        registered.push(name);
        handler = async () => {
          await jobHandler({ id: 'j1', name, payload: {} as never, attempts: 1, maxAttempts: 5 });
        };
      },
      start: async () => undefined,
      stop: async () => undefined,
      stats: async () => ({ pending: 0, processing: 0, completed: 0, failed: 0, dead: 0 }),
      recoverStuck: async () => ({ released: 0, dead: 0 }),
    });

    expect(registered).toEqual(['sweep_sequences']);

    const sequenceId = await makeSequence({ steps: steps(0) });
    const leadId = await makeLead();
    await enrollOrThrow(sequenceId, leadId);

    expect(handler).not.toBeNull();
    await (handler as unknown as () => Promise<void>)();

    expect(provider.calls).toHaveLength(1);
  });
});
