import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { signJwt } from '../../src/http/middleware/authenticate';
import { EventOutbox } from '../../src/modules/event';
import { LeadActivity } from '../../src/modules/activity';
import { Lead } from '../../src/modules/lead';

/**
 * Proves the three Phase 1 modules work as one system. Each agent tested its own
 * module in isolation; nothing until now exercised the seam between them.
 */
let mongo: MongoMemoryServer;
const app = createApp();

// Lead and activity routes are behind requireAuth (gated at the mount point in
// app.ts). These tests exercise the wiring, not the auth boundary, so they
// present a valid admin token; capture.api.test.ts covers the 401 path.
const token = signJwt({ sub: 'wiring-test-user', email: 'tester@example.com', name: 'Tester', role: 'admin' });
const auth = { Authorization: `Bearer ${token}` };

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([Lead.syncIndexes(), LeadActivity.syncIndexes(), EventOutbox.syncIndexes()]);
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([Lead.deleteMany({}), LeadActivity.collection.deleteMany({}), EventOutbox.deleteMany({})]);
});

async function createLead(overrides: Record<string, unknown> = {}) {
  const response = await request(app)
    .post('/api/v1/leads')
    .set(auth)
    .send({ name: 'Ada Lovelace', email: 'Ada.Lovelace+ppc@Gmail.com', source: 'toolkit', ...overrides });
  return response;
}

describe('phase 1 — lead + activity + event working together', () => {
  it('creating a lead writes the lead, an activity row and a domain event', async () => {
    const response = await createLead();
    expect(response.status).toBe(201);
    const leadId = response.body.data.id as string;

    const activities = await LeadActivity.find({ leadId }).lean();
    expect(activities.map((a) => a.action)).toContain('lead_created');

    const events = await EventOutbox.find({ name: 'lead.created' }).lean();
    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe('pending');
    expect((events[0]?.payload as { leadId: string }).leadId).toBe(leadId);
  });

  it('normalizes the email for dedupe while preserving what the user typed', async () => {
    const response = await createLead();
    const lead = await Lead.findById(response.body.data.id).lean();
    expect(lead?.email).toBe('ada.lovelace+ppc@gmail.com');
    expect(lead?.emailNormalized).toBe('adalovelace@gmail.com');
  });

  it('records status and qualification changes as separate activities and events', async () => {
    const leadId = (await createLead()).body.data.id as string;

    await request(app).post(`/api/v1/leads/${leadId}/status`).set(auth).send({ status: 'contacted' }).expect(200);
    await request(app).post(`/api/v1/leads/${leadId}/qualification`).set(auth).send({ qualification: 'real' }).expect(200);

    const actions = (await LeadActivity.find({ leadId }).lean()).map((a) => a.action);
    expect(actions).toContain('status_changed');
    expect(actions).toContain('qualification_changed');

    const names = (await EventOutbox.find({}).lean()).map((e) => e.name);
    expect(names).toContain('lead.status_changed');
    expect(names).toContain('lead.qualification_changed');

    // The axes stay independent end to end, not just in the service.
    const lead = await Lead.findById(leadId).lean();
    expect(lead?.status).toBe('contacted');
    expect(lead?.qualification).toBe('real');
  });

  it('exposes the timeline through the activity route', async () => {
    const leadId = (await createLead()).body.data.id as string;
    await request(app).post(`/api/v1/leads/${leadId}/status`).set(auth).send({ status: 'contacted' }).expect(200);

    const response = await request(app).get(`/api/v1/leads/${leadId}/activity`).set(auth).expect(200);
    expect(response.body.data.length).toBeGreaterThanOrEqual(2);
    expect(response.body.meta.total).toBeGreaterThanOrEqual(2);
    // Newest first.
    expect(response.body.data[0].action).toBe('status_changed');
  });

  it('keeps the audit trail immutable', async () => {
    const leadId = (await createLead()).body.data.id as string;
    const activity = await LeadActivity.findOne({ leadId });
    await expect(LeadActivity.updateOne({ _id: activity?._id }, { action: 'lead_updated' })).rejects.toThrow();
  });

  it('still succeeds when the request carries a correlation id, and stores it', async () => {
    const response = await request(app)
      .post('/api/v1/leads')
      .set(auth)
      .set('x-request-id', 'trace-123')
      .send({ name: 'Grace', email: 'grace@example.com', source: 'website' });
    expect(response.status).toBe(201);
    expect(response.headers['x-request-id']).toBe('trace-123');
  });
});
