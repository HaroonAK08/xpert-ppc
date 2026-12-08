import express, { type Express } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { errorHandler, notFoundHandler } from '../../src/http/middleware/error-handler';
import { requestId } from '../../src/http/middleware/request-id';
import { captureLimiter, createLimiter } from '../../src/http/middleware/rate-limit';
import { LeadActivity } from '../../src/modules/activity';
import { EventOutbox } from '../../src/modules/event';
import { Lead } from '../../src/modules/lead';
import { CaptureIdempotency } from '../../src/modules/capture/capture.service';
import { createCaptureRouter } from '../../src/modules/capture/capture.routes';

let mongo: MongoMemoryServer;
let app: Express;
/** Separate app so the strict limiter's budget is spent only where it is tested. */
let limitedApp: Express;

function buildApp(limiter: express.RequestHandler): Express {
  const instance = express();
  instance.use(requestId);
  instance.use(express.json());
  // Mounted at the root here; the orchestrator mounts the same router under /api/v1.
  instance.use(createCaptureRouter({ limiter }));
  instance.use(notFoundHandler);
  instance.use(errorHandler);
  return instance;
}

const payload = {
  name: 'Ada Lovelace',
  email: 'Ada.Lovelace+ppc@GoogleMail.com',
  company: 'Analytical Engines',
  website: 'https://analytical.test',
  phone: '0300 1234567',
  message: 'We need a Google Ads audit.',
  service: 'Google Ads Management',
  sourceTool: 'google-ads',
  sourcePath: '/google-ads',
  utm: { source: 'google', medium: 'cpc', campaign: 'brand' },
};

function post(body: Record<string, unknown> = payload) {
  return request(app)
    .post('/capture')
    .set('user-agent', 'Mozilla/5.0 (capture-test)')
    .set('referer', 'https://xpertppc.com/google-ads')
    .send(body);
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { dbName: 'capture_api_test' });
  await Promise.all([
    Lead.syncIndexes(),
    LeadActivity.syncIndexes(),
    EventOutbox.syncIndexes(),
    CaptureIdempotency.syncIndexes(),
  ]);
  // A generous limiter for the functional tests; the real one is exercised below
  // against its own app so the two cannot spend each other's budget.
  app = buildApp(createLimiter({ windowMs: 60_000, limit: 1000 }));
  limitedApp = buildApp(captureLimiter);
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    Lead.deleteMany({}),
    LeadActivity.collection.deleteMany({}),
    EventOutbox.deleteMany({}),
    CaptureIdempotency.deleteMany({}),
  ]);
});

describe('POST /capture', () => {
  it('creates a lead from the toolkit form and maps every field', async () => {
    const response = await post();
    expect(response.status).toBe(201);

    const lead = await Lead.findById(response.body.data.id as string).lean();
    expect(lead).not.toBeNull();
    expect(lead?.source).toBe('toolkit');
    expect(lead?.status).toBe('new');
    expect(lead?.qualification).toBe('unreviewed');
    expect(lead?.sourceDetail).toBe('google-ads');
    expect(lead?.sourcePath).toBe('/google-ads');
    expect((lead?.customFields as { service?: string }).service).toBe('Google Ads Management');
    expect(lead?.utm?.campaign).toBe('brand');
    expect(lead?.email).toBe('ada.lovelace+ppc@googlemail.com');
    expect(lead?.emailNormalized).toBe('adalovelace@gmail.com');
    expect(lead?.meta?.userAgent).toBe('Mozilla/5.0 (capture-test)');
    expect(lead?.meta?.referer).toBe('https://xpertppc.com/google-ads');
    expect(lead?.meta?.ip).toBeTruthy();
  });

  it('records no marketing consent for a form with no checkbox', async () => {
    const response = await post();
    const lead = await Lead.findById(response.body.data.id as string).lean();

    expect(lead?.consent?.marketing).toBe(false);
    expect(lead?.consent?.basis).toBe('none');
    expect(lead?.consent?.capturedAt).toBeNull();
  });

  it('records consent with its evidence when the visitor ticks the box', async () => {
    const response = await post({ ...payload, consentMarketing: true });
    const lead = await Lead.findById(response.body.data.id as string).lean();

    expect(lead?.consent?.marketing).toBe(true);
    expect(lead?.consent?.basis).toBe('explicit_checkbox');
    expect(lead?.consent?.capturedAt).toBeInstanceOf(Date);
    expect(lead?.consent?.ip).toBeTruthy();
  });

  it('writes the activity row and the outbox event through the shared wiring', async () => {
    const response = await post();
    const leadId = response.body.data.id as string;

    const activities = await LeadActivity.find({ leadId }).lean();
    expect(activities.map((entry) => entry.action)).toContain('lead_created');
    // Attributed to the API, not to a person who did not do it.
    expect(activities[0]?.actorType).toBe('api');

    const events = await EventOutbox.find({ name: 'lead.created' }).lean();
    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe('pending');
  });

  it('traces the submission back to its request id', async () => {
    const response = await request(app)
      .post('/capture')
      .set('x-request-id', 'trace-capture-1')
      .send({ email: 'grace@example.com' });

    expect(response.status).toBe(201);
    const activity = await LeadActivity.findOne({ leadId: response.body.data.id as string }).lean();
    expect(activity?.correlationId).toBe('trace-capture-1');
  });
});

describe('idempotency', () => {
  it('returns the original lead when the same key is replayed', async () => {
    const first = await post().set('idempotency-key', 'form-abc');
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/capture')
      .set('idempotency-key', 'form-abc')
      .send({ ...payload, message: 'Resent after a timeout.' });

    expect(second.status).toBe(200);
    expect(second.body.data.id).toBe(first.body.data.id);
    expect(second.body.meta.idempotent).toBe(true);
    // The replay did not change the stored lead, and did not add a second one.
    expect(second.body.data.message).toBe('We need a Google Ads audit.');
    expect(await Lead.countDocuments({})).toBe(1);
  });

  it('treats a different key as a different submission', async () => {
    await post().set('idempotency-key', 'form-1');
    await post().set('idempotency-key', 'form-2');
    expect(await Lead.countDocuments({})).toBe(2);
  });

  it('expires the key after 24 hours', async () => {
    await post().set('idempotency-key', 'form-expiring');
    const row = await CaptureIdempotency.findOne({ key: 'form-expiring' }).lean();
    const ttlMs = (row?.expiresAt.getTime() ?? 0) - Date.now();
    expect(ttlMs).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
  });

  it('rejects an oversized idempotency key', async () => {
    const response = await post().set('idempotency-key', 'x'.repeat(201));
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
  });
});

describe('the public contract cannot reach internal state', () => {
  it('rejects a payload that tries to set its own status and owner', async () => {
    const response = await post({
      ...payload,
      status: 'converted',
      ownerId: '507f1f77bcf86cd799439011',
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
    // Zod reports unknown keys against the object, so the offending names are in
    // the message rather than the path — the client is still told exactly which.
    const details = response.body.error.details as { field: string; message: string }[];
    const reported = details.map((detail) => `${detail.field} ${detail.message}`).join(' ');
    expect(reported).toMatch(/status/);
    expect(reported).toMatch(/ownerId/);
    expect(await Lead.countDocuments({})).toBe(0);
  });

  it.each([
    ['qualification', { qualification: 'real' }],
    ['tags', { tags: ['vip'] }],
    ['emailStatus', { emailStatus: 'unsubscribed' }],
    ['source', { source: 'manual' }],
    ['consent', { consent: { marketing: true } }],
  ])('rejects %s', async (_field, extra) => {
    const response = await post({ ...payload, ...extra });
    expect(response.status).toBe(400);
  });

  it('still creates the lead as new and unowned when the payload is clean', async () => {
    const response = await post();
    const lead = await Lead.findById(response.body.data.id as string).lean();
    expect(lead?.status).toBe('new');
    expect(lead?.ownerId).toBeNull();
    expect(lead?.qualification).toBe('unreviewed');
    expect(lead?.tags).toEqual([]);
  });

  it('returns every field error in one response', async () => {
    const response = await post({
      email: 'not-an-email',
      website: 'x'.repeat(400),
      name: 'y'.repeat(200),
    });

    expect(response.status).toBe(400);
    const fields = (response.body.error.details as { field: string }[]).map((detail) => detail.field);
    expect(fields).toEqual(expect.arrayContaining(['email', 'website', 'name']));
  });
});

describe('rate limiting', () => {
  it('advertises the policy on every response', async () => {
    const response = await post();
    expect(response.headers['ratelimit-policy']).toBeDefined();
    expect(response.headers['ratelimit']).toBeDefined();
    // Draft-7 headers only; the legacy X-RateLimit-* set is off.
    expect(response.headers['x-ratelimit-limit']).toBeUndefined();
  });

  it('stops a flood of submissions from one address with the shared envelope', async () => {
    const send = () =>
      request(limitedApp).post('/capture').send({ email: 'flood@example.com', sourceTool: 'google-ads' });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect((await send()).status).toBe(201);
    }

    const blocked = await send();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('rate_limited');
    expect(await Lead.countDocuments({})).toBe(10);
  });
});
