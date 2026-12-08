import { describe, expect, it } from 'vitest';
import type { Eligibility, EmailPurpose, SequenceStep } from '../../src/contracts';
import type { RecordActivityInput } from '../../src/modules/activity';
import type { EligibilityLead } from '../../src/modules/mail';
import {
  computeNextSendAt,
  isTerminalDenyReason,
  MS_PER_HOUR,
  nextSendAtForStep,
  unenrollReasonForDeny,
  type SequenceRecord,
  type SequenceStore,
  type SequenceWritable,
} from '../../src/modules/sequence/sequence.service';
import { setEnabled } from '../../src/modules/sequence/sequence.service';
import {
  enroll,
  resume,
  type EnrollDeps,
  type EnrollmentRecord,
  type EnrollmentStore,
  type NewEnrollment,
} from '../../src/modules/sequence/enrollment.service';
import {
  createSequenceSchema,
  sequenceStepsSchema,
} from '../../src/modules/sequence/sequence.schemas';

/* ------------------------------------------------------------------ *
 * Fakes. No database, no mongoose — the point of the store ports.
 * ------------------------------------------------------------------ */

const NOW = new Date('2026-03-01T09:00:00.000Z');

function step(overrides: Partial<SequenceStep> = {}): SequenceStep {
  return { delayHours: 0, subject: 'Hello', body: 'Body text.', ...overrides };
}

function sequenceRecord(overrides: Partial<SequenceRecord> = {}): SequenceRecord {
  return {
    id: 'seq-1',
    name: 'Welcome',
    description: '',
    steps: [step()],
    enabled: true,
    purpose: 'transactional',
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

type StoreCall = { op: string; id?: string };

function fakeSequenceStore(initial: SequenceRecord[] = []): SequenceStore & { calls: StoreCall[] } {
  const rows = new Map(initial.map((row) => [row.id, row]));
  const calls: StoreCall[] = [];

  return {
    calls,
    async create(input: SequenceWritable) {
      const row: SequenceRecord = { ...input, id: `seq-${rows.size + 1}`, createdAt: NOW, updatedAt: NOW };
      rows.set(row.id, row);
      calls.push({ op: 'create', id: row.id });
      return row;
    },
    async findById(id) {
      calls.push({ op: 'findById', id });
      return rows.get(id) ?? null;
    },
    async update(id, patch) {
      calls.push({ op: 'update', id });
      const existing = rows.get(id);
      if (!existing) return null;
      const updated = { ...existing, ...patch, updatedAt: NOW };
      rows.set(id, updated);
      return updated;
    },
    async list(filter) {
      calls.push({ op: 'list' });
      const items = [...rows.values()];
      return { items, total: items.length, page: filter.page, pageSize: filter.pageSize };
    },
    async remove(id) {
      calls.push({ op: 'remove', id });
      return rows.delete(id);
    },
  };
}

function enrollmentRecord(overrides: Partial<EnrollmentRecord> = {}): EnrollmentRecord {
  return {
    id: 'enr-1',
    sequenceId: 'seq-1',
    leadId: 'lead-1',
    currentStep: 0,
    status: 'active',
    nextSendAt: NOW,
    lastSentAt: null,
    lockedUntil: null,
    lockedBy: null,
    stoppedReason: null,
    attempts: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function fakeEnrollmentStore(initial: EnrollmentRecord[] = []): EnrollmentStore & {
  calls: StoreCall[];
  rows: Map<string, EnrollmentRecord>;
} {
  const rows = new Map(initial.map((row) => [row.id, row]));
  const calls: StoreCall[] = [];
  const key = (sequenceId: string, leadId: string): string => `${sequenceId}:${leadId}`;

  const findPair = (sequenceId: string, leadId: string): EnrollmentRecord | null =>
    [...rows.values()].find((row) => key(row.sequenceId, row.leadId) === key(sequenceId, leadId)) ?? null;

  return {
    calls,
    rows,
    async insertIfAbsent(input: NewEnrollment) {
      calls.push({ op: 'insertIfAbsent' });
      const existing = findPair(input.sequenceId, input.leadId);
      if (existing) return { record: existing, created: false };
      const row = enrollmentRecord({
        id: `enr-${rows.size + 1}`,
        sequenceId: input.sequenceId,
        leadId: input.leadId,
        nextSendAt: input.nextSendAt,
      });
      rows.set(row.id, row);
      return { record: row, created: true };
    },
    async restart(input: NewEnrollment) {
      calls.push({ op: 'restart' });
      const existing = findPair(input.sequenceId, input.leadId);
      const row = enrollmentRecord({
        ...(existing ?? {}),
        id: existing?.id ?? `enr-${rows.size + 1}`,
        sequenceId: input.sequenceId,
        leadId: input.leadId,
        currentStep: 0,
        status: 'active',
        stoppedReason: null,
        attempts: 0,
        nextSendAt: input.nextSendAt,
      });
      rows.set(row.id, row);
      return row;
    },
    async findById(id) {
      calls.push({ op: 'findById', id });
      return rows.get(id) ?? null;
    },
    async findByPair(sequenceId, leadId) {
      calls.push({ op: 'findByPair' });
      return findPair(sequenceId, leadId);
    },
    async update(id, patch) {
      calls.push({ op: 'update', id });
      const existing = rows.get(id);
      if (!existing) return null;
      const updated: EnrollmentRecord = {
        ...existing,
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.currentStep !== undefined ? { currentStep: patch.currentStep } : {}),
        ...(patch.nextSendAt !== undefined ? { nextSendAt: patch.nextSendAt } : {}),
        ...(patch.stoppedReason !== undefined ? { stoppedReason: patch.stoppedReason } : {}),
        ...(patch.attempts !== undefined ? { attempts: patch.attempts } : {}),
        updatedAt: NOW,
      };
      rows.set(id, updated);
      return updated;
    },
    async list(filter) {
      calls.push({ op: 'list' });
      const items = [...rows.values()];
      return { items, total: items.length, page: filter.page, pageSize: filter.pageSize };
    },
    async stopAllForLead(leadId) {
      calls.push({ op: 'stopAllForLead' });
      return [...rows.values()].filter((row) => row.leadId === leadId);
    },
  };
}

function eligibilityLead(overrides: Partial<EligibilityLead> = {}): EligibilityLead {
  return { id: 'lead-1', email: 'ada@acme.test', emailStatus: 'active', ...overrides };
}

type DepsOverrides = Partial<EnrollDeps> & { recorded?: RecordActivityInput[] };

function makeDeps(overrides: DepsOverrides = {}): EnrollDeps & { recorded: RecordActivityInput[] } {
  const recorded = overrides.recorded ?? [];
  return {
    sequences: overrides.sequences ?? fakeSequenceStore([sequenceRecord()]),
    enrollments: overrides.enrollments ?? fakeEnrollmentStore(),
    loadLead: overrides.loadLead ?? (async () => eligibilityLead()),
    checkEligibility: overrides.checkEligibility ?? (async (): Promise<Eligibility> => ({ allowed: true })),
    record:
      overrides.record ??
      (async (input: RecordActivityInput) => {
        recorded.push(input);
        return null;
      }),
    now: overrides.now ?? (() => NOW),
    recorded,
  };
}

/* ------------------------------------------------------------------ *
 * Step validation
 * ------------------------------------------------------------------ */

describe('step validation', () => {
  it('accepts a well-formed sequence', () => {
    const parsed = createSequenceSchema.safeParse({
      name: 'Welcome',
      purpose: 'transactional',
      steps: [{ delayHours: 0, subject: 'Hi', body: 'Thanks for getting in touch.' }],
    });
    expect(parsed.success).toBe(true);
  });

  it('refuses a negative delay — it would be due forever', () => {
    const parsed = sequenceStepsSchema.safeParse([{ delayHours: -1, subject: 'Hi', body: 'Body' }]);
    expect(parsed.success).toBe(false);
  });

  it('accepts a zero delay: "immediately on enrollment" is legitimate', () => {
    const parsed = sequenceStepsSchema.safeParse([{ delayHours: 0, subject: 'Hi', body: 'Body' }]);
    expect(parsed.success).toBe(true);
  });

  it('refuses an empty subject or body rather than defaulting them', () => {
    expect(sequenceStepsSchema.safeParse([{ delayHours: 1, subject: '', body: 'Body' }]).success).toBe(false);
    expect(sequenceStepsSchema.safeParse([{ delayHours: 1, subject: 'Hi', body: '  ' }]).success).toBe(false);
  });

  it('enforces the subject and body limits', () => {
    expect(
      sequenceStepsSchema.safeParse([{ delayHours: 1, subject: 'x'.repeat(201), body: 'Body' }]).success,
    ).toBe(false);
    expect(
      sequenceStepsSchema.safeParse([{ delayHours: 1, subject: 'Hi', body: 'x'.repeat(20_001) }]).success,
    ).toBe(false);
    expect(
      sequenceStepsSchema.safeParse([{ delayHours: 1, subject: 'x'.repeat(200), body: 'x'.repeat(20_000) }])
        .success,
    ).toBe(true);
  });

  it('reports every bad field at once, not just the first', () => {
    const parsed = createSequenceSchema.safeParse({
      name: '',
      purpose: 'newsletter',
      steps: [{ delayHours: -5, subject: '', body: '' }],
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues.length).toBeGreaterThan(2);
  });

  it('requires an explicit purpose — marketing must never be reached by default', () => {
    const parsed = createSequenceSchema.safeParse({ name: 'Welcome', steps: [] });
    expect(parsed.success).toBe(false);
  });

  it('defaults a new sequence to disabled', () => {
    const parsed = createSequenceSchema.parse({ name: 'Welcome', purpose: 'marketing' });
    expect(parsed.enabled).toBe(false);
  });

  it('rejects unknown keys instead of silently dropping them', () => {
    const parsed = createSequenceSchema.safeParse({
      name: 'Welcome',
      purpose: 'transactional',
      stpes: [],
    });
    expect(parsed.success).toBe(false);
  });
});

/* ------------------------------------------------------------------ *
 * Scheduling arithmetic
 * ------------------------------------------------------------------ */

describe('computeNextSendAt', () => {
  it('adds delayHours to the reference time', () => {
    expect(computeNextSendAt(48, NOW).getTime()).toBe(NOW.getTime() + 48 * MS_PER_HOUR);
  });

  it('treats 0 as "now"', () => {
    expect(computeNextSendAt(0, NOW).getTime()).toBe(NOW.getTime());
  });

  it('clamps a negative delay to now rather than scheduling in the past', () => {
    expect(computeNextSendAt(-10, NOW).getTime()).toBe(NOW.getTime());
  });

  it('handles fractional hours', () => {
    expect(computeNextSendAt(0.5, NOW).getTime()).toBe(NOW.getTime() + 30 * 60_000);
  });
});

describe('nextSendAtForStep', () => {
  const steps = [step({ delayHours: 0 }), step({ delayHours: 24 }), step({ delayHours: 72 })];

  it('schedules from the step at that index', () => {
    expect(nextSendAtForStep(steps, 1, NOW)?.getTime()).toBe(NOW.getTime() + 24 * MS_PER_HOUR);
  });

  it('returns undefined past the end — that is the completion signal', () => {
    expect(nextSendAtForStep(steps, 3, NOW)).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ *
 * Deny-reason policy
 * ------------------------------------------------------------------ */

describe('deny reason policy', () => {
  it('treats the permanent refusals as terminal', () => {
    for (const reason of [
      'unsubscribed',
      'suppressed',
      'bounced',
      'complained',
      'no_consent',
      'sequence_disabled',
    ] as const) {
      expect(isTerminalDenyReason(reason)).toBe(true);
    }
  });

  it('treats a fixable address problem as a skip, not a stop', () => {
    for (const reason of ['no_address', 'invalid_address', 'placeholder_address', 'frequency_cap'] as const) {
      expect(isTerminalDenyReason(reason)).toBe(false);
    }
  });

  it('maps a deny reason onto the nearest honest unenroll reason', () => {
    expect(unenrollReasonForDeny('unsubscribed')).toBe('unsubscribed');
    expect(unenrollReasonForDeny('no_consent')).toBe('consent_revoked');
    // Contract gap: UNENROLL_REASONS has no 'bounced'/'complained'.
    expect(unenrollReasonForDeny('bounced')).toBe('suppressed');
    expect(unenrollReasonForDeny('complained')).toBe('suppressed');
    expect(unenrollReasonForDeny('sequence_disabled')).toBe('sequence_disabled');
  });
});

/* ------------------------------------------------------------------ *
 * enroll()
 * ------------------------------------------------------------------ */

describe('enroll', () => {
  it('refuses a sequence that does not exist', async () => {
    const deps = makeDeps({ sequences: fakeSequenceStore([]) });
    await expect(enroll('seq-1', 'lead-1', {}, deps)).resolves.toEqual({
      ok: false,
      reason: 'sequence_not_found',
    });
  });

  it('refuses a disabled sequence', async () => {
    const deps = makeDeps({ sequences: fakeSequenceStore([sequenceRecord({ enabled: false })]) });
    await expect(enroll('seq-1', 'lead-1', {}, deps)).resolves.toEqual({
      ok: false,
      reason: 'sequence_disabled',
    });
  });

  it('refuses a sequence with no steps — there is nothing to send', async () => {
    const deps = makeDeps({ sequences: fakeSequenceStore([sequenceRecord({ steps: [] })]) });
    await expect(enroll('seq-1', 'lead-1', {}, deps)).resolves.toEqual({ ok: false, reason: 'no_steps' });
  });

  it('refuses a lead that does not exist', async () => {
    const deps = makeDeps({ loadLead: async () => null });
    await expect(enroll('seq-1', 'lead-1', {}, deps)).resolves.toEqual({ ok: false, reason: 'lead_not_found' });
  });

  it('refuses an ineligible lead and records why, without writing an enrollment', async () => {
    const enrollments = fakeEnrollmentStore();
    const deps = makeDeps({
      enrollments,
      checkEligibility: async (): Promise<Eligibility> => ({ allowed: false, reason: 'no_consent' }),
    });

    const result = await enroll('seq-1', 'lead-1', {}, deps);

    expect(result).toEqual({ ok: false, reason: 'not_eligible', denyReason: 'no_consent' });
    expect(enrollments.rows.size).toBe(0);
    expect(deps.recorded).toHaveLength(1);
    expect(deps.recorded[0]?.action).toBe('email_suppressed');
    expect(deps.recorded[0]?.metadata).toMatchObject({ stage: 'enrollment', reason: 'no_consent' });
  });

  it('passes the sequence purpose to the gate, so marketing is judged as marketing', async () => {
    const seen: EmailPurpose[] = [];
    const deps = makeDeps({
      sequences: fakeSequenceStore([sequenceRecord({ purpose: 'marketing' })]),
      checkEligibility: async (input): Promise<Eligibility> => {
        seen.push(input.purpose);
        return { allowed: true };
      },
    });

    await enroll('seq-1', 'lead-1', {}, deps);
    expect(seen).toEqual(['marketing']);
  });

  it('computes nextSendAt from the first step delayHours', async () => {
    const deps = makeDeps({
      sequences: fakeSequenceStore([sequenceRecord({ steps: [step({ delayHours: 6 }), step({ delayHours: 48 })] })]),
    });

    const result = await enroll('seq-1', 'lead-1', {}, deps);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.enrollment.nextSendAt?.getTime()).toBe(NOW.getTime() + 6 * MS_PER_HOUR);
    expect(result.enrollment.currentStep).toBe(0);
    expect(result.enrollment.status).toBe('active');
  });

  it('records a sequence_enrolled activity on success', async () => {
    const deps = makeDeps();
    await enroll('seq-1', 'lead-1', {}, deps);
    expect(deps.recorded.map((entry) => entry.action)).toEqual(['sequence_enrolled']);
  });

  it('reports a second enrollment as already_enrolled instead of creating one', async () => {
    const enrollments = fakeEnrollmentStore();
    const deps = makeDeps({ enrollments });

    const first = await enroll('seq-1', 'lead-1', {}, deps);
    const second = await enroll('seq-1', 'lead-1', {}, deps);

    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, reason: 'already_enrolled' });
    expect(enrollments.rows.size).toBe(1);
  });

  it('force restarts an existing enrollment instead of refusing it', async () => {
    const enrollments = fakeEnrollmentStore([
      enrollmentRecord({ currentStep: 2, status: 'stopped', stoppedReason: 'manual' }),
    ]);
    const deps = makeDeps({ enrollments });

    const result = await enroll('seq-1', 'lead-1', { force: true }, deps);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.enrollment.currentStep).toBe(0);
    expect(result.enrollment.status).toBe('active');
    expect(result.enrollment.stoppedReason).toBeNull();
    expect(enrollments.rows.size).toBe(1);
  });
});

/* ------------------------------------------------------------------ *
 * Disabling
 * ------------------------------------------------------------------ */

describe('setEnabled', () => {
  it('disabling flips the flag and nothing else', async () => {
    const store = fakeSequenceStore([sequenceRecord({ enabled: true })]);
    const updated = await setEnabled('seq-1', false, store);

    expect(updated?.enabled).toBe(false);
    // The only write was the update: no enrollment store is even reachable from
    // here, which is the structural version of "disabling deletes nothing".
    expect(store.calls).toEqual([{ op: 'update', id: 'seq-1' }]);
  });

  it('leaves existing enrollments untouched, so re-enabling resumes them', async () => {
    const sequences = fakeSequenceStore([sequenceRecord({ enabled: true })]);
    const enrollments = fakeEnrollmentStore();
    await enroll('seq-1', 'lead-1', {}, makeDeps({ sequences, enrollments }));

    await setEnabled('seq-1', false, sequences);
    expect(enrollments.rows.size).toBe(1);
    expect([...enrollments.rows.values()][0]?.status).toBe('active');

    await setEnabled('seq-1', true, sequences);
    expect(enrollments.rows.size).toBe(1);
  });
});

/* ------------------------------------------------------------------ *
 * resume()
 * ------------------------------------------------------------------ */

describe('resume', () => {
  it('recomputes nextSendAt from now, not from the stale stored value', async () => {
    const stale = new Date(NOW.getTime() - 21 * 24 * MS_PER_HOUR);
    const enrollments = fakeEnrollmentStore([
      enrollmentRecord({ status: 'paused', currentStep: 1, nextSendAt: stale }),
    ]);
    const sequences = fakeSequenceStore([
      sequenceRecord({ steps: [step({ delayHours: 0 }), step({ delayHours: 12 })] }),
    ]);

    const resumed = await resume('enr-1', enrollments, sequences, NOW);

    expect(resumed?.status).toBe('active');
    expect(resumed?.nextSendAt?.getTime()).toBe(NOW.getTime() + 12 * MS_PER_HOUR);
  });

  it('completes an enrollment that has no step left to resume into', async () => {
    const enrollments = fakeEnrollmentStore([enrollmentRecord({ status: 'paused', currentStep: 5 })]);
    const sequences = fakeSequenceStore([sequenceRecord()]);

    const resumed = await resume('enr-1', enrollments, sequences, NOW);

    expect(resumed?.status).toBe('completed');
    expect(resumed?.nextSendAt).toBeNull();
  });
});
