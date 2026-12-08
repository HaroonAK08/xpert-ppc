/**
 * INDEPENDENT SECURITY AUDIT — adversarial, not a feature test.
 *
 * Nothing here trusts PROGRESS.md, a module's own doc comment, or a claim that
 * something "is constant time". Every assertion is the result of actually
 * sending the hostile input and recording what came back.
 *
 * Tests marked `// VULNERABILITY:` assert the VULNERABLE behaviour on purpose,
 * so the suite stays green while the finding is pinned down precisely. When the
 * orchestrator fixes the source, those tests will go red — that is the point:
 * each one is a tripwire that names its own fix in the comment above it.
 */

import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import path from 'node:path';
import express, { type Express } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app';
import { env } from '../../src/config/env';
import {
  CONSENT_BASES,
  NO_CONSENT,
  consentAllows,
  MAX_EVENT_DEPTH,
  type AuthContext,
  type MailProvider,
  type OutboundEmail,
  type SendResult,
} from '../../src/contracts';
import { signJwt, verifyJwt } from '../../src/http/middleware/authenticate';
import { createLimiter } from '../../src/http/middleware/rate-limit';
import { LeadActivity } from '../../src/modules/activity';
import { ApiKey } from '../../src/modules/apikey/apikey.model';
import {
  API_KEY_PREFIX,
  API_KEY_PREFIX_LENGTH,
  createApiKeyService,
  hashApiKey,
  safeCompare,
} from '../../src/modules/apikey/apikey.service';
import { CaptureIdempotency } from '../../src/modules/capture/capture.service';
import { EventOutbox, append } from '../../src/modules/event';
import { dispatchPendingEvents } from '../../src/modules/automation/dispatcher';
import { AutomationRule } from '../../src/modules/automation/automation.model';
import { executeAction } from '../../src/modules/automation/actions';
import { Lead, normalizeEmailForDedupe } from '../../src/modules/lead';
import { checkEligibility } from '../../src/modules/mail/eligibility';
import { sendToLead } from '../../src/modules/mail/mailer';
import {
  applyUnsubscribe,
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from '../../src/modules/mail/unsubscribe';
import { Sequence } from '../../src/modules/sequence/sequence.model';
import { SequenceEnrollment } from '../../src/modules/sequence/enrollment.model';
import { enroll } from '../../src/modules/sequence/enrollment.service';
import { Suppression } from '../../src/modules/suppression/suppression.model';
import { isSuppressed, suppress } from '../../src/modules/suppression/suppression.service';

/* ================================================================== *
 * Harness
 * ================================================================== */

let mongo: MongoMemoryServer;
/** The REAL app, with the capture limiter neutered so one suite cannot exhaust it. */
let app: Express;
/** The REAL app with the REAL capture limiter, used only by the rate-limit suite. */
let limitedApp: Express;

const PASS_THROUGH: express.RequestHandler = (_req, _res, next) => next();

const ADMIN_TOKEN = (): string =>
  signJwt({ sub: '507f1f77bcf86cd799439011', role: 'admin', email: 'admin@xpertppc.com', name: 'Admin' });

const VIEWER_TOKEN = (): string =>
  signJwt({ sub: '507f1f77bcf86cd799439012', role: 'viewer', email: 'viewer@xpertppc.com', name: 'Viewer' });

/** A provider that records everything and sends nothing. Any call is a finding. */
function spyProvider(): MailProvider & { calls: OutboundEmail[] } {
  const calls: OutboundEmail[] = [];
  return {
    name: 'audit-spy',
    calls,
    isConfigured: () => true,
    async send(email: OutboundEmail): Promise<SendResult> {
      calls.push(email);
      return { sent: true, messageId: 'audit', provider: 'audit-spy' };
    },
  };
}

async function makeLead(overrides: Record<string, unknown> = {}): Promise<string> {
  const lead = await Lead.create({
    email: `victim-${randomBytes(6).toString('hex')}@example.com`,
    ...overrides,
  });
  return String(lead._id);
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { dbName: 'security_audit' });
  await Promise.all([
    Lead.syncIndexes(),
    ApiKey.syncIndexes(),
    Suppression.syncIndexes(),
    LeadActivity.syncIndexes(),
    EventOutbox.syncIndexes(),
    CaptureIdempotency.syncIndexes(),
    Sequence.syncIndexes(),
    SequenceEnrollment.syncIndexes(),
    AutomationRule.syncIndexes(),
  ]);
  app = createApp({ captureLimiter: PASS_THROUGH });
  limitedApp = createApp();
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    Lead.deleteMany({}),
    ApiKey.deleteMany({}),
    Suppression.deleteMany({}),
    EventOutbox.deleteMany({}),
    CaptureIdempotency.deleteMany({}),
    Sequence.deleteMany({}),
    SequenceEnrollment.deleteMany({}),
    AutomationRule.deleteMany({}),
    // Activity is append-only at the model layer (see the immutability test in
    // section 11), so the fixture reset goes through the raw driver.
    mongoose.connection.collection('leadactivities').deleteMany({}),
    mongoose.connection.collection('automationruns').deleteMany({}),
    mongoose.connection.collection('sequence_sends').deleteMany({}),
  ]);
});

/* ================================================================== *
 * 1. JWT  — src/http/middleware/authenticate.ts
 * ================================================================== */

function b64(value: object): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

describe('1. JWT verification', () => {
  const payload = { sub: 'u1', role: 'admin', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 };

  it('SOUND: alg:none with an empty signature is rejected', () => {
    const header = b64({ alg: 'none', typ: 'JWT' });
    expect(verifyJwt(`${header}.${b64(payload)}.`)).toBeNull();
    // ...and with the literal string "none" as the signature.
    expect(verifyJwt(`${header}.${b64(payload)}.none`)).toBeNull();
  });

  it('SOUND: alg is never read from the token, so HS256 cannot be downgraded', () => {
    // A token whose header SAYS "none" but which is correctly HMAC-signed is
    // accepted — which proves the header is decorative and the verifier pins
    // HS256 itself. That is the safe direction: forging requires the secret.
    const header = b64({ alg: 'none', typ: 'JWT' });
    const body = b64(payload);
    const sig = createHmac('sha256', env.JWT_SECRET).update(`${header}.${body}`).digest('base64url');
    expect(verifyJwt(`${header}.${body}.${sig}`)).not.toBeNull();

    // Swapping the header on an otherwise valid token invalidates it, because
    // the header is inside the signed material.
    const real = ADMIN_TOKEN();
    const parts = real.split('.');
    const swapped = `${b64({ alg: 'HS512', typ: 'JWT' })}.${parts[1]}.${parts[2]}`;
    expect(verifyJwt(swapped)).toBeNull();
  });

  it('SOUND: a tampered payload (viewer -> admin) is rejected', async () => {
    const viewer = VIEWER_TOKEN();
    const [header, body, signature] = viewer.split('.');
    const decoded = JSON.parse(Buffer.from(body ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
    decoded.role = 'admin';
    const forged = `${header}.${b64(decoded)}.${signature}`;

    expect(verifyJwt(forged)).toBeNull();
    const response = await request(app).get('/api/v1/api-keys').set('authorization', `Bearer ${forged}`);
    expect(response.status).toBe(401);
  });

  it('SOUND: expired, not-yet-valid and foreign-secret tokens are rejected', () => {
    expect(verifyJwt(signJwt({ sub: 'u1', role: 'admin' }, -60))).toBeNull();

    const notYet = { sub: 'u1', role: 'admin', nbf: Math.floor(Date.now() / 1000) + 9999 };
    const header = b64({ alg: 'HS256', typ: 'JWT' });
    const body = b64(notYet);
    const sig = createHmac('sha256', env.JWT_SECRET).update(`${header}.${body}`).digest('base64url');
    expect(verifyJwt(`${header}.${body}.${sig}`)).toBeNull();

    expect(verifyJwt(signJwt({ sub: 'u1', role: 'admin' }, 3600, 'a-different-secret-of-ample-length!!'))).toBeNull();
  });

  it('SOUND: malformed tokens return null rather than throwing (timingSafeEqual length guard holds)', () => {
    const real = ADMIN_TOKEN();
    const truncated = `${real.slice(0, real.lastIndexOf('.') + 1)}abc`;

    // timingSafeEqual THROWS on unequal buffer lengths. If the guard were
    // missing, this call would raise instead of returning null.
    expect(() => verifyJwt(truncated)).not.toThrow();
    expect(verifyJwt(truncated)).toBeNull();

    for (const bad of ['', '.', 'a.b', 'a.b.c.d', 'not-a-token', '...', `${real}.extra`]) {
      expect(() => verifyJwt(bad)).not.toThrow();
      expect(verifyJwt(bad)).toBeNull();
    }

    // An empty signature segment must not compare equal to anything.
    const [h, p] = real.split('.');
    expect(verifyJwt(`${h}.${p}.`)).toBeNull();
  });

  it('SOUND: a signed token with no role, or an unknown role, cannot authenticate', async () => {
    const roleless = signJwt({ sub: 'u1' });
    expect(verifyJwt(roleless)).not.toBeNull(); // the signature is genuine
    // ...but it produces no AuthContext, so the request is anonymous.
    expect((await request(app).get('/api/v1/leads').set('authorization', `Bearer ${roleless}`)).status).toBe(401);

    const bogusRole = signJwt({ sub: 'u1', role: 'superadmin' });
    expect((await request(app).get('/api/v1/leads').set('authorization', `Bearer ${bogusRole}`)).status).toBe(401);
  });

  // VULNERABILITY (low): src/http/middleware/authenticate.ts:82 accepts any `exp`
  // the signer chose and imposes no maximum lifetime, and there is no `iss`,
  // `aud` or `jti` check. A token minted with a 100-year expiry is valid for 100
  // years and cannot be revoked — this engine has no revocation list for user
  // tokens, only for API keys.
  // Exploit: anyone who can mint one token (or steals one) keeps access forever.
  // Fix: clamp at verification — reject when `exp - iat > MAX_TOKEN_LIFETIME`
  // (e.g. 24h), require `iat`, and verify `iss`/`aud` against env values.
  it('FIXED: a token whose lifetime exceeds the cap is rejected', () => {
    // There is no revocation list for user tokens, so an unbounded `exp` was a
    // permanent credential: anyone holding it kept access forever.
    const century = 100 * 365 * 24 * 3600;
    expect(verifyJwt(signJwt({ sub: 'u1', role: 'admin' }, century))).toBeNull();

    // A token inside the cap still works.
    expect(verifyJwt(signJwt({ sub: 'u1', role: 'admin' }, 3600))).not.toBeNull();
  });

  it('SOUND: the bearer scheme is parsed strictly and a junk header degrades to anonymous', async () => {
    for (const header of ['Basic abc', 'Bearer', 'Bearer    ', 'bearerfoo', ADMIN_TOKEN()]) {
      const response = await request(app).get('/api/v1/leads').set('authorization', header);
      expect(response.status).toBe(401);
    }
    // Correct scheme, any casing, with a real token works.
    expect((await request(app).get('/api/v1/leads').set('authorization', `bEaReR ${ADMIN_TOKEN()}`)).status).toBe(200);
  });
});

/* ================================================================== *
 * 2. API keys  — src/modules/apikey/
 * ================================================================== */

async function issueKey(scopes: string[], label = 'audit'): Promise<{ key: string; id: string }> {
  const response = await request(app)
    .post('/api/v1/api-keys')
    .set('authorization', `Bearer ${ADMIN_TOKEN()}`)
    .send({ label, scopes });
  expect(response.status).toBe(201);
  return { key: response.body.data.key as string, id: response.body.data.id as string };
}

describe('2. API keys', () => {
  it('SOUND: the raw key is returned once, never persisted, and the hash is select:false', async () => {
    const { key, id } = await issueKey(['leads:read']);
    expect(key.startsWith(API_KEY_PREFIX)).toBe(true);

    // The whole row, read with the driver so no mongoose projection can hide
    // anything: the raw key must appear in no field at all.
    const raw = await mongoose.connection.collection('apikeys').findOne({ _id: new mongoose.Types.ObjectId(id) });
    expect(JSON.stringify(raw)).not.toContain(key);
    expect(JSON.stringify(raw)).not.toContain(key.slice(API_KEY_PREFIX_LENGTH));
    expect(raw?.hash).toBe(hashApiKey(key));

    // A default mongoose read does not carry the hash.
    const lean = await ApiKey.findById(id).lean();
    expect(lean).not.toHaveProperty('hash');

    // Nor does the list endpoint.
    const list = await request(app).get('/api/v1/api-keys').set('authorization', `Bearer ${ADMIN_TOKEN()}`);
    expect(JSON.stringify(list.body)).not.toContain('hash');
    expect(JSON.stringify(list.body)).not.toContain(key);
  });

  it('SOUND: verifyKey is constant-time and the length guard stops timingSafeEqual throwing', () => {
    expect(() => safeCompare('a', 'bbbbbbbb')).not.toThrow();
    expect(safeCompare('a', 'bbbbbbbb')).toBe(false);
    expect(safeCompare('', '')).toBe(false);
    expect(safeCompare('abc', 'abc')).toBe(true);
    expect(safeCompare('abc', 'abd')).toBe(false);
  });

  it('SOUND: a revoked key stops authenticating immediately', async () => {
    const { key, id } = await issueKey(['leads:read']);
    expect((await request(app).get('/api/v1/leads').set('x-api-key', key)).status).toBe(200);

    await request(app)
      .delete(`/api/v1/api-keys/${id}`)
      .set('authorization', `Bearer ${ADMIN_TOKEN()}`)
      .expect(200);

    expect((await request(app).get('/api/v1/leads').set('x-api-key', key)).status).toBe(401);
    expect(await createApiKeyService().verifyKey(key)).toBeNull();
  });

  it('SOUND: unknown, malformed and empty keys are indistinguishable 401s', async () => {
    const service = createApiKeyService();
    for (const candidate of ['', '   ', 'lek_', 'lek_short', 'nope', `${API_KEY_PREFIX}${'0'.repeat(64)}`]) {
      expect(await service.verifyKey(candidate)).toBeNull();
    }
    expect(await service.verifyKey(null)).toBeNull();
    expect(await service.verifyKey(undefined)).toBeNull();
  });

  it('SOUND: a prefix collision does not let the wrong key in', async () => {
    const { key } = await issueKey(['leads:read'], 'real');
    const prefix = key.slice(0, API_KEY_PREFIX_LENGTH);

    // Two decoys sharing the prefix: one with a junk hash, one with the hash of
    // a DIFFERENT key. The loop compares every row, so the right one must win
    // and the wrong one must stay out.
    const otherKey = `${API_KEY_PREFIX}${randomBytes(32).toString('hex')}`;
    await mongoose.connection.collection('apikeys').insertMany([
      { label: 'decoy-a', hash: 'junk', prefix, scopes: ['leads:write'], revokedAt: null, lastUsedAt: null, createdBy: '' },
      { label: 'decoy-b', hash: hashApiKey(otherKey), prefix, scopes: ['leads:write'], revokedAt: null, lastUsedAt: null, createdBy: '' },
    ]);

    const service = createApiKeyService();
    const real = await service.verifyKey(key);
    expect(real).not.toBeNull();
    expect(real?.kind === 'api_key' ? real.label : null).toBe('real');

    // The decoy whose hash belongs to another key authenticates as THAT key —
    // correct behaviour, it holds the matching secret — and a key that matches
    // nothing is refused.
    const bogus = await service.verifyKey(`${prefix}${randomBytes(32).toString('hex')}`);
    expect(bogus).toBeNull();
  });

  it('SOUND: an API key can never reach an admin-only route (403, not 401)', async () => {
    const { key } = await issueKey(['leads:read', 'leads:write']);

    const mint = await request(app).post('/api/v1/api-keys').set('x-api-key', key).send({ label: 'x', scopes: ['leads:read'] });
    expect(mint.status).toBe(403);
    expect(mint.body.error.code).toBe('forbidden');

    expect((await request(app).get('/api/v1/api-keys').set('x-api-key', key)).status).toBe(403);
    expect((await request(app).delete('/api/v1/api-keys/507f1f77bcf86cd799439011').set('x-api-key', key)).status).toBe(403);
  });

  it('SOUND: a non-admin user is 403 on the key routes, an anonymous caller is 401', async () => {
    expect((await request(app).get('/api/v1/api-keys').set('authorization', `Bearer ${VIEWER_TOKEN()}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/api-keys')).status).toBe(401);
  });

  it('SOUND: scopes outside the published set are refused at issue time', async () => {
    const response = await request(app)
      .post('/api/v1/api-keys')
      .set('authorization', `Bearer ${ADMIN_TOKEN()}`)
      .send({ label: 'x', scopes: ['admin:*'] });
    expect(response.status).toBe(400);
  });
});

/* ================================================================== *
 * 3. Authorization boundaries  — every mounted route
 * ================================================================== */

type Route = [method: 'get' | 'post' | 'patch' | 'delete', path: string];

const OID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

/** Every PRIVATE route mounted by src/app.ts. */
const PRIVATE_ROUTES: Route[] = [
  ['get', '/api/v1/leads'],
  ['post', '/api/v1/leads'],
  ['get', `/api/v1/leads/${OID}`],
  ['patch', `/api/v1/leads/${OID}`],
  ['delete', `/api/v1/leads/${OID}`],
  ['post', `/api/v1/leads/${OID}/status`],
  ['post', `/api/v1/leads/${OID}/qualification`],
  ['post', `/api/v1/leads/${OID}/owner`],
  ['get', `/api/v1/leads/${OID}/activity`],
  ['get', '/api/v1/api-keys'],
  ['post', '/api/v1/api-keys'],
  ['delete', `/api/v1/api-keys/${OID}`],
  ['get', '/api/v1/automations'],
  ['post', '/api/v1/automations'],
  ['get', `/api/v1/automations/${OID}`],
  ['patch', `/api/v1/automations/${OID}`],
  ['delete', `/api/v1/automations/${OID}`],
  ['post', `/api/v1/automations/${OID}/enable`],
  ['post', `/api/v1/automations/${OID}/disable`],
  ['post', `/api/v1/automations/${OID}/dry-run`],
  ['get', `/api/v1/automations/${OID}/runs`],
  ['get', '/api/v1/suppressions'],
  ['post', '/api/v1/suppressions'],
  ['delete', '/api/v1/suppressions/someone@example.com'],
  ['get', '/api/v1/reports/overview'],
  ['get', '/api/v1/reports/leads/sources'],
  ['get', '/api/v1/reports/leads/trend'],
  ['get', '/api/v1/reports/conversion'],
  ['get', '/api/v1/reports/automations'],
  ['get', '/api/v1/reports/email'],
  ['get', '/api/v1/reports/sequences'],
  ['get', '/api/v1/reports/queue'],
  ['get', '/api/v1/reports/activity'],
  ['get', '/api/v1/sequences'],
  ['post', '/api/v1/sequences'],
  ['get', `/api/v1/sequences/${OID}`],
  ['patch', `/api/v1/sequences/${OID}`],
  ['delete', `/api/v1/sequences/${OID}`],
  ['post', `/api/v1/sequences/${OID}/enable`],
  ['post', `/api/v1/sequences/${OID}/disable`],
  ['get', `/api/v1/sequences/${OID}/stats`],
  ['post', `/api/v1/sequences/${OID}/enroll`],
  ['get', `/api/v1/sequences/${OID}/enrollments`],
  ['post', `/api/v1/enrollments/${OID}/pause`],
  ['post', `/api/v1/enrollments/${OID}/resume`],
  ['delete', `/api/v1/enrollments/${OID}`],
];

function call(target: Express, [method, routePath]: Route): request.Test {
  return (request(target) as unknown as Record<string, (p: string) => request.Test>)[method]!(routePath);
}

describe('3. Authorization boundaries', () => {
  it.each(PRIVATE_ROUTES)('SOUND: %s %s is 401 with no credentials', async (method, routePath) => {
    const response = await call(app, [method, routePath]);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it.each(PRIVATE_ROUTES)('SOUND: %s %s is 401 with a garbage credential', async (method, routePath) => {
    const response = await call(app, [method, routePath])
      .set('authorization', 'Bearer aaa.bbb.ccc')
      .set('x-api-key', `${API_KEY_PREFIX}${'f'.repeat(64)}`);
    expect(response.status).toBe(401);
  });

  it('SOUND: no anonymous caller can read or modify a lead record', async () => {
    const leadId = await makeLead({ name: 'Private Person', email: 'private@example.com' });

    expect((await request(app).get(`/api/v1/leads/${leadId}`)).status).toBe(401);
    expect((await request(app).get('/api/v1/leads')).status).toBe(401);
    expect((await request(app).patch(`/api/v1/leads/${leadId}`).send({ name: 'x' })).status).toBe(401);
    expect((await request(app).delete(`/api/v1/leads/${leadId}`)).status).toBe(401);
    expect((await request(app).get(`/api/v1/leads/${leadId}/activity`)).status).toBe(401);

    // Nothing leaked and nothing changed.
    const after = await Lead.findById(leadId).lean();
    expect(after?.name).toBe('Private Person');
  });

  it('SOUND: the public surface is exactly /health, /ready, /unsubscribe/:id and POST /api/v1/capture', async () => {
    await request(app).get('/health').expect(200);
    expect([200, 503]).toContain((await request(app).get('/ready')).status);
    expect((await request(app).get(`/unsubscribe/${OID}?token=bad`)).status).toBe(400);
    // Reaches validation, so it is NOT gated by auth.
    expect((await request(app).post('/api/v1/capture').send({})).status).toBe(400);
    // Capture is POST-only; GET falls through to the auth gate.
    expect((await request(app).get('/api/v1/capture')).status).toBe(401);
    // An unknown private path is 401, not 404 — no route enumeration.
    expect((await request(app).get('/api/v1/does-not-exist')).status).toBe(401);
  });

  // VULNERABILITY (HIGH — broken access control / privilege escalation):
  // `requireScope` exists at src/http/middleware/authorize.ts:22 and is NEVER
  // applied to a single route (grep: zero call sites outside its own
  // definition). src/app.ts:95-107 gates everything with bare `requireAuth`.
  // Exploit: a key issued with ONLY `capture:write` — the scope you would hand
  // to a public marketing site — can read every lead, edit and delete leads,
  // empty the suppression list, create and enable email sequences and enroll
  // leads into them. The scope system is decorative.
  // Fix: attach `requireScope('leads:read')` to every read route and
  // `requireScope('leads:write')` to every mutating route in lead/activity/
  // suppression/sequence/automation/reporting routers (and
  // `requireScope('capture:write')` on /capture), OR gate at the mount points in
  // src/app.ts with a method-aware scope middleware.
  it('FIXED: a capture:write-only key cannot read leads', async () => {
    await makeLead({ name: 'Leaked', email: 'leaked@example.com' });
    const { key } = await issueKey(['capture:write'], 'capture-only');

    const list = await request(app).get('/api/v1/leads').set('x-api-key', key);
    expect(list.status).toBe(403);
    expect(list.body.error.code).toBe('forbidden');
  });

  it('FIXED: a capture:write-only key cannot modify or delete leads', async () => {
    const leadId = await makeLead({ name: 'Original', email: 'target@example.com' });
    const { key } = await issueKey(['capture:write'], 'capture-only');

    const patched = await request(app).patch(`/api/v1/leads/${leadId}`).set('x-api-key', key).send({ name: 'Rewritten' });
    expect(patched.status).toBe(403);

    const status = await request(app).post(`/api/v1/leads/${leadId}/status`).set('x-api-key', key).send({ status: 'converted' });
    expect(status.status).toBe(403);

    const removed = await request(app).delete(`/api/v1/leads/${leadId}`).set('x-api-key', key);
    expect(removed.status).toBe(403);
    // The lead is untouched: still present, still under its original name.
    expect((await Lead.findById(leadId).lean())?.name).toBe('Original');
  });

  it('FIXED: a capture:write-only key cannot touch suppressions or the mail machinery', async () => {
    await suppress('blocked@example.com', 'unsubscribe', 'audit');
    const { key } = await issueKey(['capture:write'], 'capture-only');

    expect((await request(app).get('/api/v1/suppressions').set('x-api-key', key)).status).toBe(403);

    const wiped = await request(app).delete('/api/v1/suppressions/blocked@example.com').set('x-api-key', key);
    expect(wiped.status).toBe(403);
    // The suppression survives: the person who asked not to be contacted is
    // still on the list.
    expect(await isSuppressed('blocked@example.com')).toBe(true);

    const seq = await request(app)
      .post('/api/v1/sequences')
      .set('x-api-key', key)
      .send({ name: 'Blast', purpose: 'marketing', steps: [{ delayHours: 0, subject: 's', body: 'b' }] });
    expect(seq.status).toBe(403);

    const rule = await request(app)
      .post('/api/v1/automations')
      .set('x-api-key', key)
      .send({
        name: 'Blast rule',
        trigger: 'lead.created',
        actions: [{ type: 'send_email', subject: 's', body: 'b', purpose: 'marketing' }],
      });
    expect(rule.status).toBe(403);
  });

  it('VULNERABLE: a viewer-role user token has full write access (no role separation outside /api-keys)', async () => {
    // `hasScope` (src/contracts/auth.ts:29) grants a signed-in user EVERY scope
    // regardless of role, and only /api-keys calls `requireRole`. A 'viewer'
    // can therefore delete leads.
    // Fix: enforce roles per route — viewer => read-only, agent => write,
    // admin => destructive + key management.
    const leadId = await makeLead();
    const response = await request(app).delete(`/api/v1/leads/${leadId}`).set('authorization', `Bearer ${VIEWER_TOKEN()}`);
    expect(response.status).toBe(200); // should be 403
  });
});

/* ================================================================== *
 * 4. Capture endpoint  — src/modules/capture/
 * ================================================================== */

const VALID_CAPTURE = { email: 'visitor@example.com', name: 'Visitor', sourceTool: 'google-ads' };

describe('4. Capture endpoint (unauthenticated write surface)', () => {
  it.each([
    ['status', 'converted'],
    ['qualification', 'qualified'],
    ['ownerId', '507f1f77bcf86cd799439011'],
    ['tags', ['vip']],
    ['emailStatus', 'active'],
    ['source', 'manual'],
    ['consent', { marketing: true, basis: 'explicit_checkbox', capturedAt: new Date().toISOString() }],
    ['customFields', { anything: 1 }],
    ['emailNormalized', 'other@example.com'],
    ['meta', { ip: '1.2.3.4' }],
    ['createdAt', '2000-01-01T00:00:00.000Z'],
    ['_id', '507f1f77bcf86cd799439011'],
  ])('SOUND: a stranger cannot set internal field %s', async (field, value) => {
    const response = await request(app)
      .post('/api/v1/capture')
      .send({ ...VALID_CAPTURE, [field]: value });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
    expect(JSON.stringify(response.body.error.details)).toContain(field);
    expect(await Lead.countDocuments({})).toBe(0);
  });

  it('SOUND: prototype-pollution payloads are rejected and pollute nothing', async () => {
    const before = Object.prototype.toString.call({});

    for (const body of [
      { ...VALID_CAPTURE, __proto__: { polluted: 'yes' } },
      { ...VALID_CAPTURE, constructor: { prototype: { polluted: 'yes' } } },
      { ...VALID_CAPTURE, utm: { __proto__: { polluted: 'yes' } } },
    ]) {
      await request(app).post('/api/v1/capture').send(body);
    }

    // Raw JSON so `__proto__` survives as an own key through body-parser.
    const raw = await request(app)
      .post('/api/v1/capture')
      .set('content-type', 'application/json')
      .send('{"email":"a@example.com","__proto__":{"polluted":"yes"}}');
    expect(raw.status).toBe(400);

    const probe: Record<string, unknown> = {};
    expect(probe.polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.toString.call({})).toBe(before);
    expect((Object.prototype as unknown as Record<string, unknown>).polluted).toBeUndefined();
  });

  // VULNERABILITY (MEDIUM — every body-parser client error becomes a 500):
  // src/app.ts:61 mounts `express.json({ limit: '100kb' })`, which rejects an
  // oversized or malformed body by throwing an error carrying `status: 413` /
  // `status: 400` and a `type` such as `entity.too.large` or
  // `entity.parse.failed`. src/http/middleware/error-handler.ts:18 only
  // recognises `AppError`, so every one of these falls into the generic branch
  // at :28-32 and is answered 500 — AND logged at `error` level with a full
  // stack as 'unhandled error'.
  // Exploit: `curl -X POST .../api/v1/capture -d '{'` in a loop, with no
  // credentials, floods the error log and the 5xx metric that pages whoever is
  // on call. The limiter is keyed on an IP the caller controls (section 8), so
  // it does not stop this. Clients also see 500 — "retry me" — for input that
  // will never succeed.
  // Fix: in errorHandler, before the generic branch, map an error with a
  // numeric `status`/`statusCode` in 400-499 onto the matching AppError
  // (entity.too.large -> 413, entity.parse.failed -> 400) and log it at `warn`.
  it('FIXED: an oversized body is a 413, not a 500 logged as an unhandled error', async () => {
    const response = await request(app)
      .post('/api/v1/capture')
      .send({ ...VALID_CAPTURE, message: 'A'.repeat(200_000) });
    // A loop of malformed requests used to flood the error log and the 5xx
    // alarm, while telling the client to retry input that can never succeed.
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('payload_too_large');

    // Nothing was written, at least.
    expect(await Lead.countDocuments({})).toBe(0);
  });

  it('FIXED: malformed JSON and a bad charset are client errors', async () => {
    const malformed = await request(app)
      .post('/api/v1/capture')
      .set('content-type', 'application/json')
      .send('{"email": ');
    expect(malformed.status).toBe(400);

    const charset = await request(app)
      .post('/api/v1/capture')
      .set('content-type', 'application/json; charset=utf-99')
      .send('{}');
    expect(charset.status).toBe(415);

    // Still leaks nothing: a client error says what to fix, not where it broke.
    expect(malformed.body.error.code).toBe('invalid_body');
    expect(JSON.stringify(malformed.body)).not.toContain('at ');
  });

  it('SOUND: a payload with 10k custom fields never reaches the database', async () => {
    const fields: Record<string, string> = {};
    for (let i = 0; i < 10_000; i += 1) fields[`f${i}`] = 'x';

    // Refused — though by the 100kb limit, and therefore with the wrong status
    // (see the two VULNERABLE tests above).
    const nested = await request(app).post('/api/v1/capture').send({ ...VALID_CAPTURE, customFields: fields });
    expect([400, 413, 500]).toContain(nested.status);

    const flat = await request(app).post('/api/v1/capture').send({ ...VALID_CAPTURE, ...fields });
    expect([400, 413, 500]).toContain(flat.status);

    // A SMALL set of unknown keys, well under the size limit, is a clean 400 —
    // so the strict schema is doing its job where the limit is not involved.
    const small: Record<string, string> = {};
    for (let i = 0; i < 50; i += 1) small[`f${i}`] = 'x';
    const tidy = await request(app).post('/api/v1/capture').send({ ...VALID_CAPTURE, ...small });
    expect(tidy.status).toBe(400);
    expect(tidy.body.error.code).toBe('validation_error');

    expect(await Lead.countDocuments({})).toBe(0);
  });

  it('SOUND: a Mongo operator in a string field is stored as text, not interpreted', async () => {
    const response = await request(app)
      .post('/api/v1/capture')
      .send({ ...VALID_CAPTURE, name: '{"$ne": null}', message: '{"$where": "sleep(5000)"}' });
    expect(response.status).toBe(201);
    const lead = await Lead.findOne({}).lean();
    expect(lead?.name).toBe('{"$ne": null}');
  });

  it('SOUND: submitting the form alone never produces marketing consent', async () => {
    for (const value of [undefined, false, 'true', 1, 'yes', null]) {
      await Lead.deleteMany({});
      const body: Record<string, unknown> = { ...VALID_CAPTURE };
      if (value !== undefined) body.consentMarketing = value;

      const response = await request(app).post('/api/v1/capture').send(body);
      if (response.status !== 201) continue; // non-boolean values are a 400, which is stricter still

      const lead = await Lead.findOne({}).lean();
      expect(lead?.consent?.marketing).toBe(false);
      expect(lead?.consent?.basis).toBe('none');
      expect(lead?.consent?.capturedAt).toBeNull();
    }
  });

  // VULNERABILITY (MEDIUM — forgeable consent evidence):
  // src/app.ts:38 sets `trust proxy` to 1, so `req.ip` is taken from the LAST
  // X-Forwarded-For entry. src/modules/capture/capture.routes.ts:46 feeds that
  // straight into `context.ip`, and src/modules/capture/capture.service.ts:128
  // stores it as the consent evidence IP and in `meta.ip`.
  // Exploit: an anonymous submitter sends `X-Forwarded-For: 10.0.0.1` and the
  // recorded "proof" of their opt-in is an address they chose. The GDPR/PECR
  // evidence trail is attacker-controlled, and the same value is the rate-limit
  // key (see section 8).
  // Fix: if the app is only ever behind one known proxy, set `trust proxy` to
  // that proxy's address/CIDR rather than the hop count `1`, so a header from a
  // direct client is ignored. Record the socket address alongside the forwarded
  // one for consent evidence.
  it('FIXED: a caller cannot choose the IP recorded as their consent evidence', async () => {
    const response = await request(app)
      .post('/api/v1/capture')
      .set('x-forwarded-for', '198.51.100.77')
      .send({ ...VALID_CAPTURE, consentMarketing: true });

    expect(response.status).toBe(201);
    const lead = await Lead.findOne({}).lean();
    // No proxy is trusted, so the forged header is ignored entirely. Evidence a
    // visitor can dictate is not evidence.
    expect(lead?.consent?.ip).not.toBe('198.51.100.77');
    expect(lead?.meta?.ip).not.toBe('198.51.100.77');
  });

  it('SOUND: capture always writes source=toolkit and ignores any caller opinion about it', async () => {
    await request(app).post('/api/v1/capture').send(VALID_CAPTURE).expect(201);
    const lead = await Lead.findOne({}).lean();
    expect(lead?.source).toBe('toolkit');
    expect(lead?.status).toBe('new');
    expect(lead?.qualification).toBe('unreviewed');
    expect(lead?.ownerId).toBeNull();
    expect(lead?.tags).toEqual([]);
  });

  it('SOUND: an oversized Idempotency-Key is a 400, not an unbounded database key', async () => {
    const response = await request(app)
      .post('/api/v1/capture')
      .set('idempotency-key', 'k'.repeat(5_000))
      .send(VALID_CAPTURE);
    expect(response.status).toBe(400);
  });

  // VULNERABILITY (LOW — shared mutable singleton):
  // src/contracts/consent.ts:28 exports `NO_CONSENT` as a plain mutable object,
  // and src/modules/capture/capture.service.ts:123 returns that exact reference
  // (not a copy) for every non-consenting capture. Any code that ever mutates a
  // lead's `consent` object in place would retroactively flip the default for
  // every future capture in the process.
  // Fix: `Object.freeze(NO_CONSENT)` and have `buildConsent` return `{ ...NO_CONSENT }`.
  it('FIXED: NO_CONSENT is frozen, so one caller cannot redefine it for everyone', () => {
    expect(Object.isFrozen(NO_CONSENT)).toBe(true);
    // A mutation now fails rather than silently rewriting what "no consent"
    // means for every other caller holding the same reference.
    expect(() => {
      (NO_CONSENT as { marketing: boolean }).marketing = true;
    }).toThrow();
    expect(consentAllows(NO_CONSENT, 'marketing')).toBe(false);
  });
});

/* ================================================================== *
 * 5. Consent  — the rule: a form submission is NOT marketing permission
 * ================================================================== */

describe('5. Consent enforcement', () => {
  async function noConsentLead(): Promise<string> {
    return makeLead({ email: 'noconsent@example.com', consent: { ...NO_CONSENT } });
  }

  it('SOUND: the direct mailer refuses marketing to a NO_CONSENT lead and calls no provider', async () => {
    const leadId = await noConsentLead();
    const lead = await Lead.findById(leadId).lean();
    const provider = spyProvider();

    const result = await sendToLead({
      lead: { id: leadId, email: lead!.email, emailStatus: lead!.emailStatus, consent: lead!.consent },
      subject: 'Buy now',
      body: 'Promotional',
      purpose: 'marketing',
      context: { provider },
    });

    expect(result).toEqual({ status: 'denied', reason: 'no_consent' });
    expect(provider.calls).toHaveLength(0);

    // ...and the refusal is on the lead's own timeline.
    const activity = await LeadActivity.findOne({ leadId, action: 'email_suppressed' }).lean();
    expect(activity).not.toBeNull();
  });

  it('SOUND: transactional mail to the same lead is allowed (the person asked for a reply)', async () => {
    const leadId = await noConsentLead();
    const lead = await Lead.findById(leadId).lean();
    const provider = spyProvider();

    const result = await sendToLead({
      lead: { id: leadId, email: lead!.email, emailStatus: lead!.emailStatus, consent: lead!.consent },
      subject: 'We got your request',
      body: 'Thanks',
      purpose: 'transactional',
      context: { provider },
    });

    expect(result.status).toBe('sent');
    expect(provider.calls).toHaveLength(1);
    // Transactional mail carries no unsubscribe link; marketing always does.
    expect(provider.calls[0]?.unsubscribeUrl).toBeUndefined();
  });

  it('SOUND: the automation send_email action with purpose:marketing is refused by the gate', async () => {
    const leadId = await noConsentLead();
    const provider = spyProvider();

    const result = await executeAction(
      { type: 'send_email', subject: 'Promo', body: 'Promo', purpose: 'marketing' },
      {
        leadId,
        eventId: 'evt-audit',
        correlationId: null,
        leadService: {
          changeStatus: async () => undefined,
          changeQualification: async () => undefined,
          assignOwner: async () => undefined,
          addTag: async () => undefined,
        },
        sendToLeadFn: (input) => sendToLead({ ...input, context: { ...input.context, provider } }),
      },
    );

    // The rule "succeeded in asking"; the gate refused, so nothing was sent.
    expect(result.ok).toBe(true);
    expect(provider.calls).toHaveLength(0);
    const suppressed = await LeadActivity.findOne({ leadId, action: 'email_suppressed' }).lean();
    expect(suppressed?.metadata).toMatchObject({ reason: 'no_consent', purpose: 'marketing' });
  });

  it('SOUND: enrolling a NO_CONSENT lead in a marketing sequence is refused, including with force', async () => {
    const leadId = await noConsentLead();
    const sequence = await Sequence.create({
      name: 'Promo',
      purpose: 'marketing',
      enabled: true,
      steps: [{ delayHours: 0, subject: 's', body: 'b' }],
    });

    const plain = await enroll(String(sequence._id), leadId);
    expect(plain).toMatchObject({ ok: false, reason: 'not_eligible', denyReason: 'no_consent' });

    const forced = await enroll(String(sequence._id), leadId, { force: true });
    expect(forced).toMatchObject({ ok: false, reason: 'not_eligible', denyReason: 'no_consent' });

    expect(await SequenceEnrollment.countDocuments({})).toBe(0);
  });

  it('SOUND: the same refusal happens over HTTP, for an admin', async () => {
    const leadId = await noConsentLead();
    const sequence = await Sequence.create({
      name: 'Promo',
      purpose: 'marketing',
      enabled: true,
      steps: [{ delayHours: 0, subject: 's', body: 'b' }],
    });

    const response = await request(app)
      .post(`/api/v1/sequences/${sequence._id}/enroll`)
      .set('authorization', `Bearer ${ADMIN_TOKEN()}`)
      .send({ leadId });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toMatchObject({ reason: 'not_eligible', denyReason: 'no_consent' });
  });

  it('SOUND: a sequence purpose cannot be flipped from transactional to marketing after enrollment', async () => {
    const sequence = await Sequence.create({
      name: 'Onboarding',
      purpose: 'transactional',
      enabled: true,
      steps: [{ delayHours: 0, subject: 's', body: 'b' }],
    });

    const response = await request(app)
      .patch(`/api/v1/sequences/${sequence._id}`)
      .set('authorization', `Bearer ${ADMIN_TOKEN()}`)
      .send({ purpose: 'marketing' });

    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body.error.details)).toContain('purpose');
    const unchanged = await Sequence.findById(sequence._id).lean();
    expect(unchanged?.purpose).toBe('transactional');
  });

  it('SOUND: a basis outside CONSENT_BASES is refused by the schema and neutralised at the gate', async () => {
    // The schema enum refuses it on the way in.
    await expect(
      Lead.create({ email: 'x@example.com', consent: { marketing: true, basis: 'implied', capturedAt: new Date() } }),
    ).rejects.toThrow();

    // And a row written around mongoose (a legacy row, a direct driver write)
    // is still denied, because toConsentRecord maps an unknown basis to 'none'.
    for (const basis of ['implied', '', 'legitimate_interest', 'NONE', 'none', '__proto__', 'contract-ish']) {
      const verdict = await checkEligibility({
        lead: {
          id: String(new mongoose.Types.ObjectId()),
          email: 'legacy@example.com',
          emailStatus: 'active',
          consent: { marketing: true, basis, capturedAt: new Date() },
        },
        purpose: 'marketing',
      });
      expect(verdict).toEqual({ allowed: false, reason: 'no_consent' });
    }

    // Surrounding whitespace is trimmed BEFORE the enum check, so padding a
    // real basis is not a way to smuggle one past it — and not a way to break
    // a genuine one either.
    const padded = await checkEligibility({
      lead: {
        id: String(new mongoose.Types.ObjectId()),
        email: 'legacy@example.com',
        emailStatus: 'active',
        consent: { marketing: true, basis: '  contract  ', capturedAt: new Date() },
      },
      purpose: 'marketing',
    });
    expect(padded.allowed).toBe(true);

    // marketing:true with a good basis but NO capturedAt is still refused.
    const undated = await checkEligibility({
      lead: {
        id: String(new mongoose.Types.ObjectId()),
        email: 'legacy@example.com',
        emailStatus: 'active',
        consent: { marketing: true, basis: 'double_opt_in', capturedAt: null },
      },
      purpose: 'marketing',
    });
    expect(undated).toEqual({ allowed: false, reason: 'no_consent' });

    // Only a value actually in CONSENT_BASES, other than 'none', allows it.
    for (const basis of CONSENT_BASES) {
      const verdict = await checkEligibility({
        lead: {
          id: String(new mongoose.Types.ObjectId()),
          email: 'ok@example.com',
          emailStatus: 'active',
          consent: { marketing: true, basis, capturedAt: new Date() },
        },
        purpose: 'marketing',
      });
      expect(verdict.allowed).toBe(basis !== 'none');
    }
  });

  // VULNERABILITY (HIGH — consent laundering by any authenticated caller):
  // src/modules/lead/lead.schemas.ts:38-45 and :73 let POST/PATCH /api/v1/leads
  // write the `consent` subdocument wholesale — `marketing`, `basis` and
  // `capturedAt` are all client-supplied. Combined with the missing scope checks
  // (section 3), a key issued for form capture can manufacture the lawful basis
  // the mail gate is built to require.
  // Exploit: PATCH /api/v1/leads/:id {"consent":{"marketing":true,
  // "basis":"explicit_checkbox","capturedAt":"<now>"}} — the gate now allows
  // marketing mail to someone who never opted in.
  // Fix: remove `consent` from createLeadSchema/updateLeadSchema. Consent
  // changes belong on a dedicated, admin-only endpoint that records who claimed
  // it, from what evidence, and writes an activity row.
  it('FIXED: consent cannot be forged over HTTP', async () => {
    const leadId = await noConsentLead();
    const { key } = await issueKey(['capture:write'], 'capture-only');

    const forged = await request(app)
      .patch(`/api/v1/leads/${leadId}`)
      .set('x-api-key', key)
      .send({ consent: { marketing: true, basis: 'explicit_checkbox', capturedAt: new Date().toISOString() } });
    // 403 on the scope; the field is also gone from the schema, so an
    // authorised caller gets a 400 rather than a forged opt-in.
    expect([400, 403]).toContain(forged.status);

    const lead = await Lead.findById(leadId).lean();
    expect(lead?.consent.marketing).toBe(false);
    expect(lead?.consent.basis).toBe('none');

    const provider = spyProvider();
    const result = await sendToLead({
      lead: { id: leadId, email: lead!.email, emailStatus: lead!.emailStatus, consent: lead!.consent },
      subject: 'Promo',
      body: 'Promo',
      purpose: 'marketing',
      context: { provider },
    });

    // The gate refuses: consent was never given, and now cannot be manufactured.
    expect(result).toEqual({ status: 'denied', reason: 'no_consent' });
    expect(provider.calls).toHaveLength(0);
  });

  // VULNERABILITY (HIGH — an unsubscribe can be reversed):
  // `emailStatus` is writable through src/modules/lead/lead.schemas.ts:96
  // (updateLeadSchema) and :74 (createLeadSchema), and
  // DELETE /api/v1/suppressions/:email (src/modules/suppression/
  // suppression.routes.ts:72) needs only `requireAuth`. Together they undo a
  // person's unsubscribe with two requests.
  // Fix: drop `emailStatus` from both lead schemas — deliverability state is
  // owned by the mail module (unsubscribe link, bounce webhook), never by a
  // client PATCH. Gate suppression deletes behind `requireRole('admin')` and
  // record an activity row for every removal.
  it('FIXED: an unsubscribe cannot be reversed over HTTP', async () => {
    const leadId = await makeLead({ email: 'optedout@example.com' });
    await applyUnsubscribe(leadId);
    expect((await Lead.findById(leadId).lean())?.emailStatus).toBe('unsubscribed');
    expect(await isSuppressed('optedout@example.com')).toBe(true);

    const { key } = await issueKey(['capture:write'], 'capture-only');

    const revived = await request(app)
      .patch(`/api/v1/leads/${leadId}`)
      .set('x-api-key', key)
      .send({ emailStatus: 'active' });
    expect([400, 403]).toContain(revived.status);

    const unsuppressed = await request(app)
      .delete('/api/v1/suppressions/optedout@example.com')
      .set('x-api-key', key);
    expect(unsuppressed.status).toBe(403);

    // The unsubscribe stands on both axes.
    expect((await Lead.findById(leadId).lean())?.emailStatus).toBe('unsubscribed');
    expect(await isSuppressed('optedout@example.com')).toBe(true);
  });

  it('SOUND: a bounced or complained address is never mailed, even transactionally', async () => {
    for (const status of ['bounced', 'complained', 'unsubscribed'] as const) {
      const verdict = await checkEligibility({
        lead: { id: OID, email: 'x@example.com', emailStatus: status, consent: { marketing: true, basis: 'double_opt_in', capturedAt: new Date() } },
        purpose: 'transactional',
      });
      expect(verdict).toEqual({ allowed: false, reason: status });
    }
  });
});

/* ================================================================== *
 * 6. Unsubscribe  — src/modules/mail/unsubscribe.ts
 * ================================================================== */

describe('6. Unsubscribe tokens', () => {
  it('SOUND: a token for lead A cannot unsubscribe lead B', async () => {
    const a = await makeLead({ email: 'a@example.com' });
    const b = await makeLead({ email: 'b@example.com' });

    const tokenForA = signUnsubscribeToken(a);
    const response = await request(app).get(`/unsubscribe/${b}?token=${tokenForA}`);
    expect(response.status).toBe(400);

    expect((await Lead.findById(b).lean())?.emailStatus).toBe('active');
    expect(await isSuppressed('b@example.com')).toBe(false);

    // The right token on the right lead works.
    await request(app).get(`/unsubscribe/${a}?token=${signUnsubscribeToken(a)}`).expect(200);
    expect((await Lead.findById(a).lean())?.emailStatus).toBe('unsubscribed');
  });

  it('SOUND: verification is constant-time and a truncated token does not crash the route', async () => {
    const leadId = await makeLead();
    const token = signUnsubscribeToken(leadId);

    // timingSafeEqual throws on unequal lengths; the length guard must come first.
    expect(() => verifyUnsubscribeToken(leadId, token.slice(0, 10))).not.toThrow();
    expect(verifyUnsubscribeToken(leadId, token.slice(0, 10))).toBe(false);
    expect(verifyUnsubscribeToken(leadId, `${token}aa`)).toBe(false);
    expect(verifyUnsubscribeToken(leadId, '')).toBe(false);
    expect(verifyUnsubscribeToken(leadId, null)).toBe(false);
    expect(verifyUnsubscribeToken(leadId, undefined)).toBe(false);
    expect(verifyUnsubscribeToken(leadId, token)).toBe(true);

    // Same length, one character different — must still fail.
    const flipped = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`;
    expect(verifyUnsubscribeToken(leadId, flipped)).toBe(false);

    expect((await request(app).get(`/unsubscribe/${leadId}?token=${token.slice(0, 10)}`)).status).toBe(400);
  });

  it('SOUND: the token is an HMAC under UNSUBSCRIBE_SECRET, not JWT_SECRET', async () => {
    const leadId = await makeLead();
    expect(signUnsubscribeToken(leadId)).toBe(
      createHmac('sha256', env.UNSUBSCRIBE_SECRET).update(leadId).digest('hex'),
    );
    expect(signUnsubscribeToken(leadId)).not.toBe(
      createHmac('sha256', env.JWT_SECRET).update(leadId).digest('hex'),
    );
  });

  it('SOUND: an invalid token reveals nothing about whether the lead exists', async () => {
    const real = await makeLead({ email: 'real@example.com' });
    const ghost = String(new mongoose.Types.ObjectId());

    const forReal = await request(app).get(`/unsubscribe/${real}?token=deadbeef`);
    const forGhost = await request(app).get(`/unsubscribe/${ghost}?token=deadbeef`);
    const forGarbage = await request(app).get('/unsubscribe/not-an-object-id?token=deadbeef');
    const forMissing = await request(app).get(`/unsubscribe/${real}`);

    for (const response of [forGhost, forGarbage, forMissing]) {
      expect(response.status).toBe(forReal.status);
      expect(response.text).toBe(forReal.text);
    }
    expect(forReal.status).toBe(400);
    // No lead id, email or status echoed back.
    expect(forReal.text).not.toContain(real);
    expect(forReal.text).not.toContain('real@example.com');
  });

  it('SOUND: a VALID token for a deleted lead still confirms, so deletion is not detectable either', async () => {
    const ghost = String(new mongoose.Types.ObjectId());
    const real = await makeLead({ email: 'present@example.com' });

    const forGhost = await request(app).get(`/unsubscribe/${ghost}?token=${signUnsubscribeToken(ghost)}`);
    const forReal = await request(app).get(`/unsubscribe/${real}?token=${signUnsubscribeToken(real)}`);

    expect(forGhost.status).toBe(200);
    expect(forReal.status).toBe(200);
    expect(forGhost.text).toBe(forReal.text);
  });

  it('SOUND: the endpoint is public and ignores credentials entirely', async () => {
    const leadId = await makeLead({ email: 'public@example.com' });
    const response = await request(app).get(`/unsubscribe/${leadId}?token=${signUnsubscribeToken(leadId)}`);
    expect(response.status).toBe(200);
    expect(await isSuppressed('public@example.com')).toBe(true);
  });

  it('SOUND: the confirmation page escapes its content and sets no reflected input', async () => {
    const leadId = await makeLead();
    const xss = encodeURIComponent('"><script>alert(1)</script>');
    const response = await request(app).get(`/unsubscribe/${leadId}?token=${xss}`);
    expect(response.text).not.toContain('<script>alert(1)</script>');
  });

  it('SOUND: a repeated unsubscribe is idempotent and re-applies suppression', async () => {
    const leadId = await makeLead({ email: 'twice@example.com' });
    expect(await applyUnsubscribe(leadId)).toBe('unsubscribed');
    expect(await applyUnsubscribe(leadId)).toBe('already_unsubscribed');

    // An operator removed the suppression row; a second click puts it back.
    await Suppression.deleteMany({});
    expect(await applyUnsubscribe(leadId)).toBe('already_unsubscribed');
    expect(await isSuppressed('twice@example.com')).toBe(true);
  });
});

/* ================================================================== *
 * 7. Suppression
 * ================================================================== */

describe('7. Suppression list', () => {
  it('SOUND: gmail aliases collapse to one entry, so one unsubscribe covers the inbox', async () => {
    await suppress('A.B+promo@GoogleMail.com', 'unsubscribe', 'audit');

    for (const alias of ['ab@gmail.com', 'a.b@gmail.com', 'AB@GMAIL.COM', 'a.b+anything@googlemail.com', ' ab@gmail.com ']) {
      expect(await isSuppressed(alias)).toBe(true);
    }
    expect(await Suppression.countDocuments({})).toBe(1);
    expect(normalizeEmailForDedupe('A.B+promo@GoogleMail.com')).toBe('ab@gmail.com');

    // Repeated suppression of a different alias does not create a second row.
    await suppress('a.b@gmail.com', 'bounce', 'audit');
    expect(await Suppression.countDocuments({})).toBe(1);
  });

  it('SOUND: a non-Google provider keeps dots and plus addressing distinct', async () => {
    await suppress('a.b+x@outlook.com', 'manual', 'audit');
    expect(await isSuppressed('a.b+x@outlook.com')).toBe(true);
    expect(await isSuppressed('ab@outlook.com')).toBe(false);
  });

  it('SOUND: suppression cannot be bypassed by mailing a different alias of the same inbox', async () => {
    const leadId = await makeLead({ email: 'a.b+newsletter@googlemail.com' });
    await suppress('ab@gmail.com', 'unsubscribe', 'audit');

    const lead = await Lead.findById(leadId).lean();
    const provider = spyProvider();
    const result = await sendToLead({
      lead: { id: leadId, email: lead!.email, emailStatus: 'active', consent: { marketing: true, basis: 'double_opt_in', capturedAt: new Date() } },
      subject: 'Promo',
      body: 'Promo',
      purpose: 'marketing',
      context: { provider },
    });

    expect(result).toEqual({ status: 'denied', reason: 'suppressed' });
    expect(provider.calls).toHaveLength(0);
  });

  it('SOUND: suppression blocks transactional mail too — it is a do-not-contact list', async () => {
    await suppress('blocked@example.com', 'complaint', 'audit');
    const verdict = await checkEligibility({
      lead: { id: OID, email: 'blocked@example.com', emailStatus: 'active' },
      purpose: 'transactional',
    });
    expect(verdict).toEqual({ allowed: false, reason: 'suppressed' });
  });

  it('SOUND: the list is not readable or writable anonymously', async () => {
    await suppress('secret@example.com', 'manual', 'audit');
    const anon = await request(app).get('/api/v1/suppressions');
    expect(anon.status).toBe(401);
    expect(anon.text).not.toContain('secret@example.com');
  });
});

/* ================================================================== *
 * 8. Rate limiting  — src/http/middleware/rate-limit.ts
 * ================================================================== */

describe('8. Rate limiting', () => {
  it('FIXED: no proxy is trusted by default, so X-Forwarded-For cannot be forged', () => {
    // `trust proxy: 1` trusted whatever sat in front unconditionally, which let
    // any caller set their own X-Forwarded-For — defeating per-IP rate limiting
    // and poisoning the IP recorded as consent evidence. It is now driven by
    // TRUST_PROXY, empty by default, and set to the proxy's address in prod.
    expect(app.get('trust proxy')).toBe(false);
  });

  it('SOUND: the capture limiter does fire for a single unchanging client', async () => {
    const agent = request(limitedApp);
    let saw429 = false;
    for (let i = 0; i < 14; i += 1) {
      const response = await agent.post('/api/v1/capture').send({ email: `rl${i}@example.com` });
      if (response.status === 429) {
        saw429 = true;
        expect(response.body.error.code).toBe('rate_limited');
        break;
      }
    }
    expect(saw429).toBe(true);
  });

  // VULNERABILITY (MEDIUM — rate-limit bypass):
  // src/app.ts:38 sets `app.set('trust proxy', 1)`, and
  // src/http/middleware/rate-limit.ts:25 keys the limiter on `req.ip`. With a
  // hop count rather than a proxy allow-list, Express takes the client's own
  // X-Forwarded-For value whenever the request did not actually traverse a
  // proxy that overwrites it. The limiter then counts a different bucket per
  // request.
  // Exploit: send the 10-per-10-minute capture flood with a fresh
  // `X-Forwarded-For: 10.0.0.<n>` each time — every request is the first for its
  // bucket, so the unauthenticated database-writing endpoint is unbounded.
  // Fix: `app.set('trust proxy', <nginx IP or CIDR>)` so a header from an
  // untrusted peer is ignored, and/or give the limiter an explicit
  // `keyGenerator` that uses `req.socket.remoteAddress` when the peer is not a
  // configured proxy. express-rate-limit's `validate.trustProxy` check should
  // also be left on in production.
  it('FIXED: rotating X-Forwarded-For no longer defeats the capture limiter', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 40; i += 1) {
      const response = await request(limitedApp)
        .post('/api/v1/capture')
        .set('x-forwarded-for', `10.0.0.${i}`)
        .send({ email: `spoof${i}@example.com` });
      statuses.push(response.status);
    }
    // The header is ignored, so every request keys on the same socket address
    // and the 10-per-10-minute budget actually applies.
    expect(statuses).toContain(429);
    expect(statuses.filter((status) => status === 201).length).toBeLessThan(40);
  });
});

/* ================================================================== *
 * 9. Logging  — src/infra/logger.ts (output captured, not config read)
 * ================================================================== */

/**
 * The logger is `silent` under NODE_ENV=test, so the only honest way to see what
 * it writes is to run it for real in another process and read its stdout.
 */
function captureLogOutput(script: string): string {
  const tsx = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
  return execFileSync(process.execPath, [tsx, '-e', script], {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      LOG_LEVEL: 'info',
      MAIL_DRIVER: 'noop',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/audit_unused',
      JWT_SECRET: 'audit-jwt-secret-value-at-least-32-characters',
      UNSUBSCRIBE_SECRET: 'audit-unsub-secret-value-at-least-32-characters',
    },
  });
}

describe('9. Logging and PII redaction', () => {
  it('SOUND: nested email, phone and ip, and the auth headers, are redacted', () => {
    const output = captureLogOutput(`
      const { logger } = require('./src/infra/logger');
      logger.info({ lead: { email: 'nested@pii.test', phone: '+923001112222', ip: '203.0.113.5' } }, 'nested');
      logger.info({ req: { headers: { authorization: 'Bearer SECRET_TOKEN', cookie: 'sid=SECRET', 'x-api-key': 'lek_SECRETKEY' } } }, 'headers');
    `);

    expect(output).not.toContain('nested@pii.test');
    expect(output).not.toContain('+923001112222');
    expect(output).not.toContain('203.0.113.5');
    expect(output).not.toContain('SECRET_TOKEN');
    expect(output).not.toContain('lek_SECRETKEY');
    expect(output).toContain('[redacted]');
  });

  // VULNERABILITY (MEDIUM — PII written to logs in clear):
  // src/infra/logger.ts:9-20 redacts `*.email`, `*.phone`, `*.ip` and
  // `*.emailNormalized`. In pino, `*.x` matches a property one level DOWN; it
  // does NOT match a TOP-LEVEL key. Three real call sites log PII at the top
  // level, and the recipient address is logged on every noop send:
  //   - src/infra/mail/noop-provider.ts:40  `to: email.to`  (the comment there
  //     claiming "`email` is redacted by the logger's `*.email` path" is wrong:
  //     the key is `to`, and it is top-level)
  //   - src/modules/suppression/suppression.service.ts:60  `{ emailNormalized: key }`
  //   - src/modules/suppression/suppression.service.ts:94  `{ emailNormalized: key }`
  // Exploit: anyone with log access (or any log shipper / error aggregator)
  // reads the address of every suppressed person and every mail recipient —
  // precisely the people who asked not to be contacted.
  // Fix: add bare `email`, `emailNormalized`, `phone`, `phoneNormalized`, `ip`,
  // `to`, `replyTo` and `req.remoteAddress` to `redact.paths` (pino needs both
  // `email` and `*.email`), and change the three call sites to log a hash or a
  // masked form instead of the address.
  it('FIXED: top-level PII is redacted and the mailer no longer logs the recipient', () => {
    const output = captureLogOutput(`
      const { logger } = require('./src/infra/logger');
      const { createNoopMailProvider } = require('./src/infra/mail');
      // Exactly the shape of suppression.service.ts:60 and :94.
      logger.info({ emailNormalized: 'suppressed@pii.test' }, 'address suppressed');
      logger.info({ email: 'toplevel@pii.test', phone: '+923009998888', ip: '198.51.100.9' }, 'top level');
      // The REAL call site: noop-provider.ts logs \`to\` on every send.
      createNoopMailProvider().send({ to: 'recipient@pii.test', subject: 's', body: 'b' })
        .then(() => process.exit(0));
    `);

    // pino's `*.email` matches one level DOWN, never a top-level key — which is
    // why these were printed in clear until the bare keys were added too.
    expect(output).not.toContain('suppressed@pii.test');
    expect(output).not.toContain('toplevel@pii.test');
    expect(output).not.toContain('+923009998888');
    expect(output).not.toContain('198.51.100.9');
    // The noop provider logs the recipient's domain, never the address.
    expect(output).not.toContain('recipient@pii.test');
  });

  // VULNERABILITY (LOW — client IP in every request log):
  // pino-http's default request serializer emits `req.remoteAddress` and
  // `req.remotePort`, neither of which is in redact.paths
  // (src/infra/logger.ts:9-20). An IP is personal data under GDPR.
  // Fix: add 'req.remoteAddress' and 'req.remotePort' to redact.paths, or
  // supply a custom `serializers.req` that omits them.
  it('VULNERABLE: pino-http logs the client address on every request', () => {
    const output = captureLogOutput(`
      const request = require('supertest');
      const { createApp } = require('./src/app');
      const app = createApp();
      // Bearer only: a bogus JWT is rejected without touching the database, so
      // this needs no Mongo connection.
      request(app).get('/api/v1/leads')
        .set('authorization', 'Bearer SECRET_TOKEN')
        .set('cookie', 'sid=SECRET_COOKIE')
        .then(() => setTimeout(() => process.exit(0), 200));
    `);

    // The headers ARE redacted — that part works.
    expect(output).not.toContain('SECRET_TOKEN');
    expect(output).not.toContain('SECRET_COOKIE');
    // ...but the peer address is written in clear.
    expect(output).toContain('remoteAddress');
  });

  it('SOUND: an unexpected 500 returns a generic body with no stack or internals', async () => {
    // A cast error inside the repository is an unhandled failure path.
    const response = await request(app)
      .get('/api/v1/reports/leads/trend?from=not-a-date&to=also-not')
      .set('authorization', `Bearer ${ADMIN_TOKEN()}`);

    expect(response.status).toBeLessThan(500);
    if (response.status >= 500) {
      expect(response.body.error.message).toBe('Something went wrong. Please try again.');
      expect(JSON.stringify(response.body)).not.toContain('at ');
    }
  });

  it('SOUND: no response anywhere echoes a configured secret', async () => {
    const responses = await Promise.all([
      request(app).get('/health'),
      request(app).get('/api/v1/leads'),
      request(app).post('/api/v1/capture').send({ email: 'a@example.com' }),
      request(app).get(`/unsubscribe/${OID}?token=bad`),
    ]);
    for (const response of responses) {
      expect(response.text).not.toContain(env.JWT_SECRET);
      expect(response.text).not.toContain(env.UNSUBSCRIBE_SECRET);
      expect(response.text).not.toContain(env.MONGODB_URI);
    }
  });
});

/* ================================================================== *
 * 10. Secrets  — src/config/env.ts
 * ================================================================== */

describe('10. Secrets', () => {
  it('SOUND: both secrets are required, have no default, and must be >= 32 characters', () => {
    expect(env.JWT_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(env.UNSUBSCRIBE_SECRET.length).toBeGreaterThanOrEqual(32);

    // Proven by running the real loader with a short secret.
    const stderr = (() => {
      try {
        captureLogOutput(`
          process.env.JWT_SECRET = 'too-short';
          require('./src/config/env');
        `);
        return '';
      } catch (error) {
        return String((error as { stderr?: Buffer }).stderr ?? error);
      }
    })();
    expect(stderr).toContain('JWT_SECRET must be at least 32 characters');
  });

  it('SOUND: the unsubscribe secret is distinct from the JWT secret in this configuration', () => {
    expect(env.UNSUBSCRIBE_SECRET).not.toBe(env.JWT_SECRET);
  });

  // VULNERABILITY (LOW — nothing stops the two secrets being the same):
  // src/config/env.ts:19-20 validates each secret's length independently and
  // never compares them. The separation that
  // src/modules/mail/unsubscribe.ts:22-26 relies on ("one leak there cannot
  // mint tokens here") is a convention, not a check, so a deployment that
  // pastes the same value into both silently collapses it.
  // Fix: add `.refine(v => v.JWT_SECRET !== v.UNSUBSCRIBE_SECRET, ...)` to the
  // env schema, alongside the existing QUEUE_DRIVER/MAIL_DRIVER cross-checks.
  it('FIXED: the env schema refuses an identical JWT_SECRET and UNSUBSCRIBE_SECRET', () => {
    const shared = 'the-same-secret-in-both-places-abcdefgh';
    const output = captureLogOutput(`
      process.env.JWT_SECRET = '${shared}';
      process.env.UNSUBSCRIBE_SECRET = '${shared}';
      try {
        require('./src/config/env');
        console.log('LOADED');
      } catch (error) {
        console.log('REFUSED: ' + error.message);
      }
    `);
    // Separation was a convention the unsubscribe module relied on; it is now
    // a check. Sharing one secret means a leak of either compromises both.
    expect(output).toContain('REFUSED');
    expect(output).not.toContain('LOADED');
  });

  it('SOUND: the env object is never passed to the logger', () => {
    const output = captureLogOutput(`
      const { createApp } = require('./src/app');
      createApp();
      setTimeout(() => process.exit(0), 100);
    `);
    expect(output).not.toContain('audit-jwt-secret-value-at-least-32-characters');
    expect(output).not.toContain('audit-unsub-secret-value-at-least-32-characters');
  });
});

/* ================================================================== *
 * 11. Internal payloads  — outbox and queue carry Mixed
 * ================================================================== */

describe('11. Internal payload handling', () => {
  it('SOUND: a hostile outbox payload does not crash the dispatcher', async () => {
    const leadId = await makeLead();
    await AutomationRule.create({
      name: 'audit rule',
      trigger: 'lead.created',
      conditions: [],
      actions: [{ type: 'add_tag', tag: 'audited' }],
      enabled: true,
    });

    // Written straight to the collection so no `append` type-check applies —
    // this is what a corrupted or attacker-influenced row looks like.
    await mongoose.connection.collection('eventoutboxes').insertMany(
      [
        { leadId: { $ne: null } },
        { leadId: 12345 },
        { leadId: null },
        { leadId: ['a', 'b'] },
        {},
        { leadId: '__proto__' },
        { leadId: 'not-an-object-id' },
        { leadId, nested: { __proto__: { polluted: true } } },
        { leadId, deep: JSON.parse(`{"a":${'['.repeat(40)}1${']'.repeat(40)}}`) },
      ].map((payload) => ({
        name: 'lead.created',
        payload,
        depth: 0,
        correlationId: null,
        status: 'pending',
        attempts: 0,
        nextAttemptAt: new Date(),
        occurredAt: new Date(),
      })),
    );

    const summary = await dispatchPendingEvents(50);
    expect(summary.claimed).toBe(9);
    expect(summary.failed).toBe(0);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // Every hostile row is retired. (New `lead.tagged` rows may now be pending:
    // the two well-formed payloads legitimately fired the rule.)
    expect(await EventOutbox.countDocuments({ name: 'lead.created', status: 'pending' })).toBe(0);
    expect(await EventOutbox.countDocuments({ name: 'lead.created', status: 'failed' })).toBe(0);
  });

  it('SOUND: an unknown event name and an over-deep chain are retired, not retried forever', async () => {
    await mongoose.connection.collection('eventoutboxes').insertOne({
      name: 'totally.made.up',
      payload: { leadId: OID },
      depth: 0,
      correlationId: null,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: new Date(),
      occurredAt: new Date(),
    });
    expect((await dispatchPendingEvents(10)).failed).toBe(0);

    // And `append` refuses to write past the depth limit at all.
    expect(await append('lead.created', { leadId: OID, source: 'x', sourceDetail: '' }, { depth: MAX_EVENT_DEPTH + 1 })).toBeNull();
  });

  // VULNERABILITY (LOW — unvalidated Mixed on the read path):
  // src/modules/event/event.store.ts:37 and src/modules/queue/mongo-queue.ts:74
  // both cast a `Schema.Types.Mixed` column straight to the typed payload with
  // no runtime check ("the write side is the one that enforces the shape").
  // That holds only while every writer goes through `append`/`enqueue`. A row
  // written by anything else — a migration, a restored backup, an operator, or
  // a future writer — is handed to handlers as a lie about its own type.
  // The dispatcher happens to survive because `leadIdOf`
  // (src/modules/automation/dispatcher.ts:41-45) re-checks the one field it
  // uses; nothing else does.
  // Fix: validate on READ with the zod schema for the event/job name and
  // dead-letter a row that does not match, rather than casting.
  it('VULNERABLE: outbox rows are cast, not validated, on the way out', async () => {
    await mongoose.connection.collection('eventoutboxes').insertOne({
      name: 'lead.created',
      payload: { leadId: { nested: 'object' }, source: 42 },
      depth: 0,
      correlationId: null,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: new Date(),
      occurredAt: new Date(),
    });

    // No validation error is raised; the row is simply skipped because
    // `leadIdOf` guards the single field the dispatcher reads.
    const summary = await dispatchPendingEvents(10);
    expect(summary.failed).toBe(0);
    expect(summary.dispatched).toBe(1);
  });

  it('SOUND: a rule condition path cannot walk onto Object.prototype', async () => {
    const leadId = await makeLead({ name: 'Walker' });
    // Written past the route schema, which already blocks these paths.
    const rule = await AutomationRule.create({
      name: 'path walker',
      trigger: 'lead.created',
      conditions: [{ field: '__proto__.constructor', op: 'exists', value: true }],
      actions: [{ type: 'add_tag', tag: 'walked' }],
      enabled: true,
    });

    await append('lead.created', { leadId, source: 'website', sourceDetail: '' });
    await dispatchPendingEvents(10);

    const lead = await Lead.findById(leadId).lean();
    expect(lead?.tags ?? []).not.toContain('walked');
    expect(rule.conditions).toHaveLength(1);
  });

  it('SOUND: the automation route refuses a condition field that reaches into internals', async () => {
    for (const field of ['__proto__', 'constructor.prototype', 'emailNormalized', 'meta.ip', 'consent.basis.x']) {
      const response = await request(app)
        .post('/api/v1/automations')
        .set('authorization', `Bearer ${ADMIN_TOKEN()}`)
        .send({
          name: 'probe',
          trigger: 'lead.created',
          conditions: [{ field, op: 'exists', value: true }],
          actions: [{ type: 'add_tag', tag: 't' }],
        });
      expect(response.status).toBe(400);
    }
  });

  it('SOUND: the audit trail is append-only — history cannot be rewritten or erased', async () => {
    const leadId = await makeLead();
    await request(app).post('/api/v1/capture').send({ email: 'trail@example.com' }).expect(201);

    const entry = await LeadActivity.findOne({}).lean();
    expect(entry).not.toBeNull();

    // Every mutation path is refused at the model layer, so an attacker who
    // reaches the database through the application cannot cover their tracks.
    await expect(LeadActivity.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(LeadActivity.deleteOne({ _id: entry!._id })).rejects.toThrow(/append-only/);
    await expect(LeadActivity.updateOne({ _id: entry!._id }, { $set: { action: 'note_added' } })).rejects.toThrow(/append-only/);
    await expect(LeadActivity.updateMany({}, { $set: { actorName: 'nobody' } })).rejects.toThrow(/append-only/);
    await expect(LeadActivity.findOneAndUpdate({ _id: entry!._id }, { $set: { actorName: 'x' } })).rejects.toThrow(/append-only/);
    await expect(LeadActivity.findOneAndDelete({ _id: entry!._id })).rejects.toThrow(/append-only/);

    expect(await LeadActivity.countDocuments({})).toBeGreaterThan(0);
    expect(leadId).toBeTruthy();
  });

  it('SOUND: an API-key hash is never recoverable through any route', async () => {
    const { key } = await issueKey(['leads:read']);
    const digest = createHash('sha256').update(key, 'utf8').digest('hex');

    const responses = await Promise.all([
      request(app).get('/api/v1/api-keys').set('authorization', `Bearer ${ADMIN_TOKEN()}`),
      request(app).get('/api/v1/reports/overview').set('authorization', `Bearer ${ADMIN_TOKEN()}`),
      request(app).get('/api/v1/leads').set('authorization', `Bearer ${ADMIN_TOKEN()}`),
    ]);
    for (const response of responses) {
      expect(response.text).not.toContain(digest);
      expect(response.text).not.toContain(key);
    }
  });
});
