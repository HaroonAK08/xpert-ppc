import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_EVENT_DEPTH, type AutomationAction } from '../../src/contracts';
import { LeadActivity } from '../../src/modules/activity';
import { EventOutbox, append } from '../../src/modules/event';
import { Lead, createLeadRepository, createLeadService } from '../../src/modules/lead';
import {
  AutomationRule,
  AutomationRun,
  createDefaultAutomationService,
  dispatchPendingEvents,
} from '../../src/modules/automation';
import { createLeadSideEffects } from '../../src/wiring/lead-side-effects';

/**
 * The whole reactive path, end to end: a lead is created through the real
 * service, the side-effect wiring writes the outbox row, the dispatcher claims
 * it, matches a rule and runs its actions.
 *
 * The unit tests prove each piece in isolation. This is the only thing that
 * proves the pieces are actually connected — and the only place idempotency
 * and loop protection can be demonstrated at all, because both are properties
 * of the system rather than of any one function.
 */

let mongo: MongoMemoryServer;

const OWNER_ID = new Types.ObjectId().toString();

const leadService = createLeadService(
  createLeadRepository(),
  createLeadSideEffects({ actorType: 'user', actorName: 'Tester' }),
);
const automation = createDefaultAutomationService();

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  // The unique {ruleId, eventId} index IS the idempotency guarantee; building
  // it before the first dispatch is not optional.
  await Promise.all([
    Lead.syncIndexes(),
    LeadActivity.syncIndexes(),
    EventOutbox.syncIndexes(),
    AutomationRule.syncIndexes(),
    AutomationRun.syncIndexes(),
  ]);
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    Lead.deleteMany({}),
    // The activity model refuses deleteMany by design; drop to the driver.
    LeadActivity.collection.deleteMany({}),
    EventOutbox.deleteMany({}),
    AutomationRule.deleteMany({}),
    AutomationRun.deleteMany({}),
  ]);
});

let leadCounter = 0;
async function createLead(overrides: Record<string, unknown> = {}) {
  leadCounter += 1;
  return leadService.createLead({
    name: 'Ada Lovelace',
    email: `ada+${leadCounter}@example.com`,
    source: 'toolkit',
    sourceDetail: 'google-ads',
    ...overrides,
  });
}

const WELCOME_ACTIONS: AutomationAction[] = [
  { type: 'assign_owner', ownerId: OWNER_ID },
  { type: 'add_note', text: 'Auto-assigned by the toolkit rule.' },
  { type: 'set_status', status: 'contacted' },
];

async function createWelcomeRule() {
  return automation.createRule({
    name: 'Toolkit leads go to Ada',
    trigger: 'lead.created',
    conditions: [{ field: 'source', op: 'eq', value: 'toolkit' }],
    actions: WELCOME_ACTIONS,
  });
}

async function leadCreatedEvent() {
  const event = await EventOutbox.findOne({ name: 'lead.created' }).lean();
  expect(event).not.toBeNull();
  return event!;
}

describe('automation engine — the reactive path', () => {
  it('runs a matching rule and applies every action to the lead', async () => {
    const rule = await createWelcomeRule();
    const lead = await createLead();

    const summary = await dispatchPendingEvents();
    expect(summary.claimed).toBe(1);
    expect(summary.dispatched).toBe(1);
    expect(summary.failed).toBe(0);

    const updated = await Lead.findById(lead.id).lean();
    expect(updated?.ownerId?.toString()).toBe(OWNER_ID);
    expect(updated?.status).toBe('contacted');

    const notes = await LeadActivity.find({ leadId: lead.id, action: 'note_added' }).lean();
    expect(notes).toHaveLength(1);
    expect((notes[0]?.metadata as { text: string }).text).toBe('Auto-assigned by the toolkit rule.');
    expect(notes[0]?.actorType).toBe('automation');

    const run = await AutomationRun.findOne({ ruleId: rule.id }).lean();
    expect(run?.outcome).toBe('matched');
    expect(run?.actionsRun.map((entry) => entry.type)).toEqual([
      'assign_owner',
      'add_note',
      'set_status',
    ]);
    expect(run?.actionsRun.every((entry) => entry.ok)).toBe(true);
    expect(run?.leadId?.toString()).toBe(lead.id);

    const event = await leadCreatedEvent();
    expect(event.status).toBe('done');
  });

  it('is idempotent: a redelivered event never runs the same rule twice', async () => {
    const rule = await createWelcomeRule();
    const lead = await createLead();

    await dispatchPendingEvents();

    // A second tick finds nothing new to do for this event (it is 'done'); it
    // does drain the events the automation's own changes produced.
    await dispatchPendingEvents();

    // Now the real test: force a REDELIVERY of the original event, which is
    // what a crashed worker or an expired claim actually looks like.
    const event = await leadCreatedEvent();
    await EventOutbox.updateOne(
      { _id: event._id },
      { $set: { status: 'pending', nextAttemptAt: new Date() } },
    );

    const summary = await dispatchPendingEvents();
    expect(summary.claimed).toBeGreaterThanOrEqual(1);
    expect(summary.failed).toBe(0);

    // One run row, one note. The actions did not happen twice.
    expect(await AutomationRun.countDocuments({ ruleId: rule.id })).toBe(1);
    expect(await LeadActivity.countDocuments({ leadId: lead.id, action: 'note_added' })).toBe(1);
  });

  it('a rule whose conditions do not match produces no run at all', async () => {
    const rule = await automation.createRule({
      name: 'Website leads only',
      trigger: 'lead.created',
      conditions: [{ field: 'source', op: 'eq', value: 'website' }],
      actions: [{ type: 'add_tag', tag: 'from-website' }],
    });

    const lead = await createLead({ source: 'toolkit' });
    await dispatchPendingEvents();

    expect(await AutomationRun.countDocuments({ ruleId: rule.id })).toBe(0);
    const updated = await Lead.findById(lead.id).lean();
    expect(updated?.tags ?? []).not.toContain('from-website');
    expect((await leadCreatedEvent()).status).toBe('done');
  });

  it('a disabled rule does not run', async () => {
    const rule = await createWelcomeRule();
    await automation.setEnabled(rule.id, false);

    const lead = await createLead();
    await dispatchPendingEvents();

    expect(await AutomationRun.countDocuments({ ruleId: rule.id })).toBe(0);
    expect((await Lead.findById(lead.id).lean())?.status).toBe('new');
  });

  it('loop protection: an event at MAX_EVENT_DEPTH is marked done without running rules', async () => {
    const rule = await createWelcomeRule();
    const lead = await createLead();

    // Drop the depth-0 event the create produced so only the deep one is due.
    await EventOutbox.deleteMany({});
    const eventId = await append(
      'lead.created',
      { leadId: lead.id, source: 'toolkit', sourceDetail: 'google-ads' },
      { depth: MAX_EVENT_DEPTH },
    );
    expect(eventId).not.toBeNull();

    const summary = await dispatchPendingEvents();
    expect(summary.claimed).toBe(1);
    expect(summary.failed).toBe(0);

    expect(await AutomationRun.countDocuments({ ruleId: rule.id })).toBe(0);
    expect((await EventOutbox.findById(eventId).lean())?.status).toBe('done');
    // The lead was not touched.
    expect((await Lead.findById(lead.id).lean())?.status).toBe('new');
  });

  it('a failing action is recorded but the other actions still apply', async () => {
    // Written straight to the model: the zod schema would reject this ownerId,
    // which is the point — this is the rule that got in before validation, or
    // through a migration.
    const rule = await AutomationRule.create({
      name: 'Broken owner assignment',
      trigger: 'lead.created',
      conditions: [],
      actions: [
        { type: 'assign_owner', ownerId: 'not-an-object-id' },
        { type: 'add_tag', tag: 'vip' },
        { type: 'set_status', status: 'contacted' },
      ],
      enabled: true,
      order: 0,
    });

    const lead = await createLead();
    const summary = await dispatchPendingEvents();
    expect(summary.failed).toBe(0); // the EVENT succeeded; the ACTION did not

    const updated = await Lead.findById(lead.id).lean();
    expect(updated?.tags).toContain('vip');
    expect(updated?.status).toBe('contacted');
    expect(updated?.ownerId ?? null).toBeNull();

    const run = await AutomationRun.findOne({ ruleId: rule._id }).lean();
    expect(run?.outcome).toBe('failed');
    expect(run?.actionsRun).toHaveLength(3);
    expect(run?.actionsRun[0]).toMatchObject({ type: 'assign_owner', ok: false });
    expect(run?.actionsRun[0]?.error).toContain('24-character');
    expect(run?.actionsRun[1]).toMatchObject({ type: 'add_tag', ok: true });
    expect(run?.actionsRun[2]).toMatchObject({ type: 'set_status', ok: true });
  });

  it('propagates event depth, so an automation cannot feed itself forever', async () => {
    await automation.createRule({
      name: 'Tag every created lead',
      trigger: 'lead.created',
      conditions: [],
      actions: [{ type: 'add_tag', tag: 'auto' }],
    });

    await createLead();
    await dispatchPendingEvents();

    // The tag the automation added produced its own event. It must be one level
    // deeper than the event that caused it, or the chain has no end.
    const tagged = await EventOutbox.findOne({ name: 'lead.tagged' }).lean();
    expect(tagged?.depth).toBe(1);
  });

  it('runs rules in `order` and records a run for each', async () => {
    const first = await automation.createRule({
      name: 'First',
      trigger: 'lead.created',
      actions: [{ type: 'set_status', status: 'contacted' }],
      order: 1,
    });
    const second = await automation.createRule({
      name: 'Second',
      trigger: 'lead.created',
      actions: [{ type: 'set_qualification', qualification: 'real' }],
      order: 2,
    });

    const lead = await createLead();
    await dispatchPendingEvents();

    const runs = await AutomationRun.find({}).sort({ createdAt: 1, _id: 1 }).lean();
    expect(runs.map((run) => run.ruleId.toString())).toEqual([first.id, second.id]);

    const updated = await Lead.findById(lead.id).lean();
    expect(updated?.status).toBe('contacted');
    expect(updated?.qualification).toBe('real');
  });

  it('runOncePerLead stops a rule firing again for the same lead', async () => {
    const rule = await automation.createRule({
      name: 'Once only',
      trigger: 'lead.status_changed',
      actions: [{ type: 'add_note', text: 'first touch' }],
      runOncePerLead: true,
    });

    const lead = await createLead();
    await leadService.changeStatus(lead.id, 'contacted');
    await dispatchPendingEvents();
    await leadService.changeStatus(lead.id, 'replied');
    await dispatchPendingEvents();

    const outcomes = (await AutomationRun.find({ ruleId: rule.id }).lean()).map((run) => run.outcome);
    expect(outcomes.filter((outcome) => outcome === 'matched')).toHaveLength(1);
    expect(await LeadActivity.countDocuments({ leadId: lead.id, action: 'note_added' })).toBe(1);
  });

  it('dryRun reports what would happen and changes nothing', async () => {
    const rule = await createWelcomeRule();
    const lead = await createLead();
    await EventOutbox.deleteMany({});

    const result = await automation.dryRun(rule.id, lead.id);
    expect(result.matched).toBe(true);
    expect(result.conditions).toEqual([
      { field: 'source', op: 'eq', value: 'toolkit', matched: true },
    ]);
    expect(result.wouldRun).toHaveLength(3);

    const untouched = await Lead.findById(lead.id).lean();
    expect(untouched?.status).toBe('new');
    expect(untouched?.ownerId ?? null).toBeNull();
    expect(await AutomationRun.countDocuments({})).toBe(0);
  });

  it('dryRun reports the condition that failed', async () => {
    const rule = await automation.createRule({
      name: 'Marketing consent only',
      trigger: 'lead.created',
      conditions: [
        { field: 'source', op: 'eq', value: 'toolkit' },
        { field: 'consent.marketing', op: 'eq', value: true },
      ],
      actions: [{ type: 'send_email', subject: 'Hi', body: '...', purpose: 'marketing' }],
    });

    const lead = await createLead();
    const result = await automation.dryRun(rule.id, lead.id);

    expect(result.matched).toBe(false);
    expect(result.conditions.map((condition) => condition.matched)).toEqual([true, false]);
    expect(result.wouldRun).toEqual([]);
  });
});
