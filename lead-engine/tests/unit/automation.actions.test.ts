import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationAction } from '../../src/contracts';
import { executeAction, type ActionContext, type ActionLeadService } from '../../src/modules/automation/actions';

/**
 * The executor is tested with fakes and no database. That is the point of
 * taking the lead service and the activity recorder as dependencies: an action
 * is a function of its inputs, and asserting "it called changeStatus once with
 * these arguments" is a stronger statement than "the database ended up like
 * this".
 */

type Fakes = {
  leadService: ActionLeadService & {
    changeStatus: ReturnType<typeof vi.fn>;
    changeQualification: ReturnType<typeof vi.fn>;
    assignOwner: ReturnType<typeof vi.fn>;
    addTag: ReturnType<typeof vi.fn>;
  };
  recordActivity: ReturnType<typeof vi.fn>;
  ctx: ActionContext;
};

const LEAD_ID = '6650000000000000000000aa';
const EVENT_ID = '6650000000000000000000bb';

function makeFakes(): Fakes {
  const leadService = {
    changeStatus: vi.fn(async () => ({ changed: true })),
    changeQualification: vi.fn(async () => ({ changed: true })),
    assignOwner: vi.fn(async () => ({ changed: true })),
    addTag: vi.fn(async () => ({ changed: true })),
  };
  // Stands in for `record()`; returning a truthy value means "the audit row was
  // written", which is what the actions check.
  const recordActivity = vi.fn(async () => ({ _id: 'activity' }));

  const ctx = {
    leadId: LEAD_ID,
    eventId: EVENT_ID,
    correlationId: 'req-1',
    leadService,
    recordActivity,
  } as unknown as ActionContext;

  return { leadService, recordActivity, ctx };
}

let fakes: Fakes;
beforeEach(() => {
  fakes = makeFakes();
});

describe('executeAction — lead mutations go through the service', () => {
  it('set_status calls changeStatus', async () => {
    const result = await executeAction({ type: 'set_status', status: 'contacted' }, fakes.ctx);
    expect(result).toEqual({ ok: true });
    expect(fakes.leadService.changeStatus).toHaveBeenCalledWith(LEAD_ID, 'contacted');
  });

  it('set_qualification calls changeQualification and never touches status', async () => {
    const result = await executeAction({ type: 'set_qualification', qualification: 'real' }, fakes.ctx);
    expect(result).toEqual({ ok: true });
    expect(fakes.leadService.changeQualification).toHaveBeenCalledWith(LEAD_ID, 'real');
    expect(fakes.leadService.changeStatus).not.toHaveBeenCalled();
  });

  it('assign_owner calls assignOwner, including with null to unassign', async () => {
    await executeAction({ type: 'assign_owner', ownerId: '6650000000000000000000cc' }, fakes.ctx);
    expect(fakes.leadService.assignOwner).toHaveBeenCalledWith(LEAD_ID, '6650000000000000000000cc');

    await executeAction({ type: 'assign_owner', ownerId: null }, fakes.ctx);
    expect(fakes.leadService.assignOwner).toHaveBeenLastCalledWith(LEAD_ID, null);
  });

  it('add_tag calls addTag', async () => {
    const result = await executeAction({ type: 'add_tag', tag: 'vip' }, fakes.ctx);
    expect(result).toEqual({ ok: true });
    expect(fakes.leadService.addTag).toHaveBeenCalledWith(LEAD_ID, 'vip');
  });

  it('rejects a status that is not in the enum without calling the service', async () => {
    const action = { type: 'set_status', status: 'archived' } as AutomationAction;
    const result = await executeAction(action, fakes.ctx);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('archived');
    expect(fakes.leadService.changeStatus).not.toHaveBeenCalled();
  });

  it('rejects a qualification that is not in the enum', async () => {
    const action = { type: 'set_qualification', qualification: 'maybe' } as AutomationAction;
    const result = await executeAction(action, fakes.ctx);
    expect(result.ok).toBe(false);
    expect(fakes.leadService.changeQualification).not.toHaveBeenCalled();
  });
});

describe('executeAction — activity-backed actions', () => {
  it('add_note writes a note_added activity attributed to automation', async () => {
    const result = await executeAction({ type: 'add_note', text: 'Chased by automation' }, fakes.ctx);
    expect(result).toEqual({ ok: true });

    const call = fakes.recordActivity.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(call.action).toBe('note_added');
    expect(call.actorType).toBe('automation');
    expect(call.leadId).toBe(LEAD_ID);
    expect(call.correlationId).toBe('req-1');
    expect(call.metadata).toMatchObject({ text: 'Chased by automation', eventId: EVENT_ID });
  });

  it('reports failure when the audit row could not be written', async () => {
    fakes.recordActivity.mockResolvedValueOnce(null);
    const result = await executeAction({ type: 'add_note', text: 'x' }, fakes.ctx);
    expect(result.ok).toBe(false);
  });

  it('enroll_in_sequence delegates to the enrollment service', async () => {
    // The seam is wired to the real service now. It writes its own
    // `sequence_enrolled` activity, so this action must NOT write a second one.
    const enrollFn = vi.fn().mockResolvedValue({ ok: true, enrollment: { id: 'enr-1' } });
    const result = await executeAction(
      { type: 'enroll_in_sequence', sequenceId: '6650000000000000000000dd' },
      { ...fakes.ctx, enrollInSequenceFn: enrollFn },
    );

    expect(result).toEqual({ ok: true });
    expect(enrollFn).toHaveBeenCalledWith('6650000000000000000000dd', LEAD_ID);
    expect(fakes.recordActivity).not.toHaveBeenCalled();
  });

  it('treats a refused enrolment as an outcome, not a failure', async () => {
    // A lead without marketing consent SHOULD be refused. Failing the rule would
    // retry it on every redelivery forever.
    const enrollFn = vi.fn().mockResolvedValue({ ok: false, reason: 'not_eligible' });
    const result = await executeAction(
      { type: 'enroll_in_sequence', sequenceId: '6650000000000000000000dd' },
      { ...fakes.ctx, enrollInSequenceFn: enrollFn },
    );

    expect(result).toEqual({ ok: true });
    const call = fakes.recordActivity.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(call.action).toBe('automation_skipped');
    expect(call.metadata).toMatchObject({ reason: 'not_eligible' });
  });
});

describe('executeAction — send_email seam', () => {
  const lead = { id: LEAD_ID, email: 'ada@example.com', emailStatus: 'active' };

  function wired(sendFn: ReturnType<typeof vi.fn>) {
    return { ...fakes.ctx, sendToLeadFn: sendFn, findLeadFn: vi.fn().mockResolvedValue(lead) };
  }

  it('carries the purpose through to the gated mailer, unchanged', async () => {
    // purpose is what the eligibility gate uses to decide whether consent is
    // required. If it were dropped, marketing would send as transactional.
    const sendFn = vi.fn().mockResolvedValue({ status: 'sent', messageId: 'm1', provider: 'noop' });
    const result = await executeAction(
      { type: 'send_email', subject: 'Welcome', body: 'Hello', purpose: 'marketing' },
      wired(sendFn),
    );

    expect(result).toEqual({ ok: true });
    expect(sendFn).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Welcome', body: 'Hello', purpose: 'marketing' }),
    );
  });

  it('distinguishes a transactional send from a marketing one', async () => {
    const sendFn = vi.fn().mockResolvedValue({ status: 'sent', messageId: 'm1', provider: 'noop' });
    await executeAction(
      { type: 'send_email', subject: 'Your quote', body: '...', purpose: 'transactional' },
      wired(sendFn),
    );
    expect(sendFn.mock.calls[0]?.[0]).toMatchObject({ purpose: 'transactional' });
  });

  it('does not record email_sent itself — the mailer owns that fact', async () => {
    const sendFn = vi.fn().mockResolvedValue({ status: 'sent', messageId: 'm1', provider: 'noop' });
    await executeAction(
      { type: 'send_email', subject: 'Welcome', body: 'Hello', purpose: 'marketing' },
      wired(sendFn),
    );
    const actions = fakes.recordActivity.mock.calls.map((c) => (c[0] as { action: string }).action);
    expect(actions).not.toContain('email_sent');
  });

  it('treats a gate denial as success — the rule asked, the gate answered', async () => {
    const sendFn = vi.fn().mockResolvedValue({ status: 'denied', reason: 'no_consent' });
    const result = await executeAction(
      { type: 'send_email', subject: 'Welcome', body: 'Hello', purpose: 'marketing' },
      wired(sendFn),
    );
    expect(result).toEqual({ ok: true });
  });

  it('reports a retryable provider failure so the action can be retried', async () => {
    const sendFn = vi.fn().mockResolvedValue({
      status: 'failed', reason: 'smtp timeout', retryable: true, provider: 'smtp',
    });
    const result = await executeAction(
      { type: 'send_email', subject: 'Welcome', body: 'Hello', purpose: 'marketing' },
      wired(sendFn),
    );
    expect(result.ok).toBe(false);
  });
});

describe('executeAction — failure isolation', () => {
  it('a throwing service call returns ok:false with the reason, and does not throw', async () => {
    fakes.leadService.assignOwner.mockRejectedValueOnce(new Error('ownerId must be a 24-character object id.'));

    const result = await executeAction({ type: 'assign_owner', ownerId: 'nope' }, fakes.ctx);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('24-character');
  });

  it('a failing action does not prevent the actions after it', async () => {
    fakes.leadService.assignOwner.mockRejectedValueOnce(new Error('boom'));

    const actions: AutomationAction[] = [
      { type: 'assign_owner', ownerId: 'nope' },
      { type: 'add_tag', tag: 'vip' },
      { type: 'set_status', status: 'contacted' },
    ];

    const results = [];
    for (const action of actions) {
      results.push(await executeAction(action, fakes.ctx));
    }

    expect(results.map((r) => r.ok)).toEqual([false, true, true]);
    expect(fakes.leadService.addTag).toHaveBeenCalledWith(LEAD_ID, 'vip');
    expect(fakes.leadService.changeStatus).toHaveBeenCalledWith(LEAD_ID, 'contacted');
  });

  it('a non-Error rejection is still reported as a string', async () => {
    fakes.leadService.addTag.mockRejectedValueOnce('plain string failure');
    const result = await executeAction({ type: 'add_tag', tag: 'vip' }, fakes.ctx);
    expect(result).toEqual({ ok: false, error: 'plain string failure' });
  });

  it('an action type nobody implemented is reported, not thrown', async () => {
    const rogue = { type: 'launch_missiles' } as unknown as AutomationAction;
    const result = await executeAction(rogue, fakes.ctx);
    expect(result.ok).toBe(false);
  });
});
