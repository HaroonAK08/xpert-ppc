import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import type express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { runEngineTick } from '../../src/worker';
import { LeadActivity } from '../../src/modules/activity';
import { EventOutbox } from '../../src/modules/event';
import { Lead } from '../../src/modules/lead';
import { CaptureIdempotency } from '../../src/modules/capture';
import { createDefaultAutomationService } from '../../src/modules/automation';
import { AutomationRun } from '../../src/modules/automation/run.model';
import { createSequence, SequenceEnrollment, SequenceSend, enroll } from '../../src/modules/sequence';

/**
 * The gap that 519 passing tests did not cover.
 *
 * Every other integration test calls `dispatchPendingEvents()` and
 * `processDueSteps()` by hand. That proves the handlers work; it proves nothing
 * about whether anything ever CALLS them. In production nothing did: the outbox
 * and the enrollment table are their own work queues, and a worker draining only
 * `queuejobs` would poll an empty collection forever while events piled up — and
 * would look perfectly healthy doing it.
 *
 * These tests go through HTTP and then through the worker's own tick. No handler
 * is invoked directly.
 */
let mongo: MongoMemoryServer;
const permissive: express.RequestHandler = (_req, _res, next) => next();
const app = createApp({ captureLimiter: permissive });

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([Lead.syncIndexes(), EventOutbox.syncIndexes(), AutomationRun.syncIndexes(), SequenceEnrollment.syncIndexes(), SequenceSend.syncIndexes()]);
}, 90_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    Lead.deleteMany({}), EventOutbox.deleteMany({}), AutomationRun.deleteMany({}),
    SequenceEnrollment.deleteMany({}), SequenceSend.deleteMany({}),
    CaptureIdempotency.deleteMany({}), LeadActivity.collection.deleteMany({}),
  ]);
});

describe('the worker tick actually drives the engine', () => {
  it('runs an automation rule for a lead captured over HTTP, with no handler called by hand', async () => {
    const service = createDefaultAutomationService();
    await service.createRule({
      name: 'Qualify toolkit leads',
      trigger: 'lead.created',
      conditions: [{ field: 'source', op: 'eq', value: 'toolkit' }],
      actions: [{ type: 'set_qualification', qualification: 'real' }],
      enabled: true,
      order: 0,
    });

    const response = await request(app).post('/api/v1/capture').send({
      name: 'Ada', email: 'tick@example.com', service: 'SEO', sourceTool: 'google-ads',
    });
    expect(response.status).toBe(201);
    const leadId = response.body.data.id as string;

    // Before the tick, the event is written but nothing has acted on it.
    expect(await EventOutbox.countDocuments({ status: 'pending' })).toBe(1);
    expect((await Lead.findById(leadId).lean())?.qualification).toBe('unreviewed');

    // This is the only thing the worker does on a timer.
    await runEngineTick();

    expect((await Lead.findById(leadId).lean())?.qualification).toBe('real');
    // The original lead.created row is done. A NEW pending row exists, because
    // the rule's own qualification change emitted its own event — carrying
    // depth 1, which is what stops a self-feeding rule from looping.
    expect(await EventOutbox.countDocuments({ name: 'lead.created', status: 'done' })).toBe(1);
    const emitted = await EventOutbox.findOne({ name: 'lead.qualification_changed' }).lean();
    expect(emitted?.depth).toBe(1);
    expect(await AutomationRun.countDocuments({ leadId, outcome: 'matched' })).toBe(1);
  });

  it('sends a due sequence step from the same tick', async () => {
    const leadId = (await request(app).post('/api/v1/capture').send({
      name: 'Grace', email: 'tickseq@example.com', service: 'SEO', sourceTool: 'google-ads',
    })).body.data.id as string;

    const sequence = await createSequence({
      name: 'Follow up', purpose: 'transactional', enabled: true,
      steps: [{ delayHours: 0, subject: 'Your audit', body: 'Hello' }],
    });
    await enroll(sequence.id, leadId);

    await runEngineTick();

    expect(await SequenceSend.countDocuments({ leadId, status: 'sent' })).toBe(1);
  });

  it('reports what it did, so an idle tick is distinguishable from a broken one', async () => {
    const idle = await runEngineTick();
    expect(idle).toEqual({ dispatched: 0, sent: 0 });
  });

  it('survives a failing dispatch rather than killing the worker loop', async () => {
    // A malformed outbox row: the payload names a lead that does not exist.
    await EventOutbox.create({
      name: 'lead.created',
      payload: { leadId: '6b0000000000000000000000', source: 'toolkit', sourceDetail: '' },
      depth: 0, correlationId: null, status: 'pending', attempts: 0, nextAttemptAt: new Date(),
    });

    // Must resolve, not throw: an unhandled rejection in a setInterval callback
    // takes the whole worker down, and one bad row would stop all processing.
    await expect(runEngineTick()).resolves.toBeDefined();
  });

  it('is safe to run concurrently, as several workers would', async () => {
    const service = createDefaultAutomationService();
    await service.createRule({
      name: 'Tag', trigger: 'lead.created', conditions: [],
      actions: [{ type: 'add_note', text: 'once' }], enabled: true, order: 0,
    });

    const leadId = (await request(app).post('/api/v1/capture').send({
      name: 'Race', email: 'tickrace@example.com', service: 'SEO', sourceTool: 'google-ads',
    })).body.data.id as string;

    await Promise.all([runEngineTick(), runEngineTick(), runEngineTick()]);

    // The rule ran once, not three times.
    expect(await LeadActivity.countDocuments({ leadId, action: 'note_added' })).toBe(1);
  });
});
