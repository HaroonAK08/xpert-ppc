import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signJwt } from '../../src/http/middleware/authenticate';
import { Lead } from '../../src/modules/lead';
import { LeadActivity } from '../../src/modules/activity';
import { EventOutbox } from '../../src/modules/event';
import { createDefaultAutomationService, dispatchPendingEvents } from '../../src/modules/automation';
import { AutomationRun } from '../../src/modules/automation/run.model';
import { createSequence, enroll, processDueSteps, SequenceEnrollment, SequenceSend } from '../../src/modules/sequence';
import { suppress } from '../../src/modules/suppression';
import { CaptureIdempotency } from '../../src/modules/capture';

/**
 * The whole engine, one scenario: a stranger submits a toolkit form and every
 * downstream mechanism runs in order. Each module has its own tests; this one
 * exists because the seams between them are where a system of parts stops
 * behaving like a system.
 */
let mongo: MongoMemoryServer;
/**
 * The real capture limiter allows 10 requests per 10 minutes, which this file
 * exceeds. It is exercised properly in capture.api.test.ts; here it would only
 * make later scenarios fail for a reason unrelated to what they test.
 */
const permissive: express.RequestHandler = (_req, _res, next) => next();
const app = createApp({ captureLimiter: permissive });
const auth = { Authorization: `Bearer ${signJwt({ sub: 'e2e', email: 'e2e@x.com', name: 'E2E', role: 'admin' })}` };

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([Lead.syncIndexes(), EventOutbox.syncIndexes(), SequenceEnrollment.syncIndexes(), SequenceSend.syncIndexes(), AutomationRun.syncIndexes()]);
}, 90_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    Lead.deleteMany({}), EventOutbox.deleteMany({}), AutomationRun.deleteMany({}),
    SequenceEnrollment.deleteMany({}), SequenceSend.deleteMany({}),
    LeadActivity.collection.deleteMany({}),
    // Idempotency keys outlive a lead wipe: without this, a later test replays
    // an earlier test's lead instead of creating its own.
    CaptureIdempotency.deleteMany({}),
  ]);
});

function capture(body: Record<string, unknown>) {
  return request(app).post('/api/v1/capture').send({
    name: 'Ada Lovelace', email: 'ada@example.com', service: 'SEO', sourceTool: 'google-ads', ...body,
  });
}

describe('end to end: form submission through to a recorded send decision', () => {
  it('runs the full chain — capture, activity, outbox, automation, enrollment, send', async () => {
    const service = createDefaultAutomationService();
    await service.createRule({
      name: 'Toolkit leads are real and owned',
      trigger: 'lead.created',
      conditions: [{ field: 'source', op: 'eq', value: 'toolkit' }],
      actions: [
        { type: 'set_qualification', qualification: 'real' },
        { type: 'add_note', text: 'Captured from the marketing toolkit.' },
      ],
      enabled: true,
      order: 0,
    });

    // 1-6. capture → lead → activity
    const response = await capture({});
    expect(response.status).toBe(201);
    const leadId = response.body.data.id as string;
    expect(response.body.data.source).toBe('toolkit');
    expect(response.body.data.sourceDetail).toBe('google-ads');
    expect(response.body.data.status).toBe('new');

    // 7. the outbox holds the event
    expect(await EventOutbox.countDocuments({ name: 'lead.created', status: 'pending' })).toBe(1);

    // 8-11. dispatch runs the rule and its actions
    const summary = await dispatchPendingEvents();
    expect(summary.dispatched).toBeGreaterThanOrEqual(1);

    const lead = await Lead.findById(leadId).lean();
    expect(lead?.qualification).toBe('real');
    // The pipeline axis is untouched by a qualification action.
    expect(lead?.status).toBe('new');

    const run = await AutomationRun.findOne({ leadId }).lean();
    expect(run?.outcome).toBe('matched');

    const actions = (await LeadActivity.find({ leadId }).lean()).map((a) => a.action);
    expect(actions).toContain('lead_created');
    expect(actions).toContain('qualification_changed');
    expect(actions).toContain('note_added');

    // 12-16. a transactional sequence may send without marketing consent
    const sequence = await createSequence({
      name: 'Audit follow-up', purpose: 'transactional', enabled: true,
      steps: [{ delayHours: 0, subject: 'Your audit', body: 'Hello {{name}}' }],
    });
    const enrolled = await enroll(sequence.id, leadId);
    expect(enrolled.ok).toBe(true);

    const sent = await processDueSteps();
    expect(sent.sent).toBe(1);

    const send = await SequenceSend.findOne({ leadId }).lean();
    expect(send?.status).toBe('sent');

    // 17. the timeline records the send
    const after = (await LeadActivity.find({ leadId }).lean()).map((a) => a.action);
    expect(after).toContain('email_sent');
  });

  it('refuses a MARKETING sequence for a lead with no recorded consent', async () => {
    // The governing rule: submitting a form is a request for a reply, not
    // permission to market.
    const leadId = (await capture({ email: 'noconsent@example.com' })).body.data.id as string;
    const lead = await Lead.findById(leadId).lean();
    expect(lead?.consent.marketing).toBe(false);
    expect(lead?.consent.basis).toBe('none');

    const sequence = await createSequence({
      name: 'Promo', purpose: 'marketing', enabled: true,
      steps: [{ delayHours: 0, subject: 'Offer', body: 'Buy' }],
    });
    const result = await enroll(sequence.id, leadId);

    expect(result.ok).toBe(false);
    expect(await SequenceSend.countDocuments({ leadId })).toBe(0);
  });

  it('sends marketing once consent is explicitly recorded', async () => {
    const leadId = (await capture({ email: 'optin@example.com', consentMarketing: true })).body.data.id as string;
    const lead = await Lead.findById(leadId).lean();
    expect(lead?.consent.marketing).toBe(true);
    expect(lead?.consent.basis).toBe('explicit_checkbox');
    expect(lead?.consent.capturedAt).toBeTruthy();

    const sequence = await createSequence({
      name: 'Promo', purpose: 'marketing', enabled: true,
      steps: [{ delayHours: 0, subject: 'Offer', body: 'Buy' }],
    });
    expect((await enroll(sequence.id, leadId)).ok).toBe(true);
    expect((await processDueSteps()).sent).toBe(1);
  });

  it('stops sending the moment a lead unsubscribes mid-sequence', async () => {
    const leadId = (await capture({ email: 'unsub@example.com', consentMarketing: true })).body.data.id as string;
    const sequence = await createSequence({
      name: 'Two step', purpose: 'marketing', enabled: true,
      steps: [
        { delayHours: 0, subject: 'One', body: 'First' },
        // Not due immediately: the point of this test is what happens BETWEEN
        // step one and step two.
        { delayHours: 24, subject: 'Two', body: 'Second' },
      ],
    });
    await enroll(sequence.id, leadId);
    expect((await processDueSteps()).sent).toBe(1);

    // Consent is rechecked at SEND time, not at enrollment.
    await Lead.updateOne({ _id: leadId }, { emailStatus: 'unsubscribed' });
    await SequenceEnrollment.updateOne({ leadId }, { nextSendAt: new Date(Date.now() - 1000) });

    const second = await processDueSteps();
    expect(second.sent).toBe(0);
    expect(await SequenceSend.countDocuments({ leadId, status: 'sent' })).toBe(1);
  });

  it('refuses a suppressed address even with consent on file', async () => {
    const leadId = (await capture({ email: 'blocked@example.com', consentMarketing: true })).body.data.id as string;
    await suppress('blocked@example.com', 'complaint', 'e2e');

    const sequence = await createSequence({
      name: 'Promo', purpose: 'marketing', enabled: true,
      steps: [{ delayHours: 0, subject: 'Offer', body: 'Buy' }],
    });
    const result = await enroll(sequence.id, leadId);
    expect(result.ok).toBe(false);
  });

  it('does not duplicate a lead when the same submission is retried', async () => {
    const key = 'idem-e2e-1';
    const first = await request(app).post('/api/v1/capture').set('Idempotency-Key', key)
      .send({ name: 'Dup', email: 'dup@example.com', service: 'SEO', sourceTool: 'google-ads' });
    const second = await request(app).post('/api/v1/capture').set('Idempotency-Key', key)
      .send({ name: 'Dup', email: 'dup@example.com', service: 'SEO', sourceTool: 'google-ads' });

    expect(first.status).toBe(201);
    expect(second.body.data.id).toBe(first.body.data.id);
    expect(await Lead.countDocuments({ emailNormalized: 'dup@example.com' })).toBe(1);
  });

  it('does not run the same rule twice when an event is redelivered', async () => {
    const service = createDefaultAutomationService();
    await service.createRule({
      name: 'Tag it', trigger: 'lead.created', conditions: [],
      actions: [{ type: 'add_note', text: 'once' }], enabled: true, order: 0,
    });

    const leadId = (await capture({ email: 'redeliver@example.com' })).body.data.id as string;
    await dispatchPendingEvents();
    const firstCount = await LeadActivity.countDocuments({ leadId, action: 'note_added' });

    // Force a genuine redelivery rather than re-dispatching a done row.
    await EventOutbox.updateMany({ name: 'lead.created' }, { status: 'pending', nextAttemptAt: new Date() });
    await dispatchPendingEvents();

    expect(await LeadActivity.countDocuments({ leadId, action: 'note_added' })).toBe(firstCount);
  });

  it('sends exactly once when two workers process the same due step', async () => {
    const leadId = (await capture({ email: 'race@example.com' })).body.data.id as string;
    const sequence = await createSequence({
      name: 'Race', purpose: 'transactional', enabled: true,
      steps: [{ delayHours: 0, subject: 'Hi', body: 'There' }],
    });
    await enroll(sequence.id, leadId);

    await Promise.all([processDueSteps(), processDueSteps()]);

    expect(await SequenceSend.countDocuments({ leadId, status: 'sent' })).toBe(1);
  });

  it('rejects a payload that tries to set its own pipeline status or owner', async () => {
    const response = await capture({ status: 'converted', ownerId: 'aaaaaaaaaaaaaaaaaaaaaaaa' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
  });

  it('reports only what actually happened', async () => {
    await capture({ email: 'report@example.com' });
    const overview = await request(app).get('/api/v1/reports/overview').set(auth).expect(200);
    expect(overview.body.data.leads.total).toBe(1);
    expect(overview.body.data.leads.byStatus.new).toBe(1);
    // Zero leads converted, so the rate is a real 0 — not null, and not invented.
    expect(overview.body.data.conversion.converted).toBe(0);
  });
});
