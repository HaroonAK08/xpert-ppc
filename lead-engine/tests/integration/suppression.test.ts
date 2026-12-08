import express, { type Express } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuthContext } from '../../src/contracts';
import { errorHandler, notFoundHandler } from '../../src/http/middleware/error-handler';
import { requestId } from '../../src/http/middleware/request-id';
import { Lead, normalizeEmailForDedupe } from '../../src/modules/lead';
import { LeadActivity } from '../../src/modules/activity';
import { checkEligibility } from '../../src/modules/mail/eligibility';
import { sendToLead } from '../../src/modules/mail/mailer';
import { buildUnsubscribeUrl, unsubscribeRouter } from '../../src/modules/mail/unsubscribe';
import { Suppression } from '../../src/modules/suppression/suppression.model';
import {
  findSuppression,
  isSuppressed,
  list,
  suppress,
  unsuppress,
} from '../../src/modules/suppression/suppression.service';
import { createSuppressionRouter } from '../../src/modules/suppression/suppression.routes';

let mongo: MongoMemoryServer;
let app: Express;

const ADMIN: AuthContext = {
  kind: 'user',
  userId: '507f1f77bcf86cd799439011',
  email: 'admin@xpertppc.com',
  name: 'Admin',
  role: 'admin',
};

/** Signed in unless the request says otherwise, so the 401 path is still testable. */
function buildTestApp(): Express {
  const instance = express();
  instance.use(requestId);
  instance.use(express.json());
  instance.use((req, _res, next) => {
    if (req.get('x-test-anonymous') !== '1') req.auth = ADMIN;
    next();
  });
  instance.use(createSuppressionRouter());
  instance.use(unsubscribeRouter);
  instance.use(notFoundHandler);
  instance.use(errorHandler);
  return instance;
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { dbName: 'suppression_test' });
  // The unique index is under test below; build it rather than racing mongoose.
  await Suppression.syncIndexes();
  app = buildTestApp();
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Suppression.deleteMany({});
  await Lead.deleteMany({});
  await LeadActivity.collection.deleteMany({});
});

/* ------------------------------------------------------------------ *
 * suppress()
 * ------------------------------------------------------------------ */

describe('suppress', () => {
  it('adds an address to the list', async () => {
    const row = await suppress('ada@acme.test', 'manual', 'admin');
    expect(row.emailNormalized).toBe('ada@acme.test');
    expect(row.reason).toBe('manual');
    expect(row.source).toBe('admin');
    expect(await Suppression.countDocuments({})).toBe(1);
  });

  it('is idempotent — twice leaves exactly one row', async () => {
    await suppress('ada@acme.test', 'bounce', 'ses_webhook');
    await suppress('ada@acme.test', 'bounce', 'ses_webhook');
    await suppress('ada@acme.test', 'bounce', 'ses_webhook');
    expect(await Suppression.countDocuments({ emailNormalized: 'ada@acme.test' })).toBe(1);
  });

  it('keeps the original createdAt but refreshes the current reason', async () => {
    const first = await suppress('ada@acme.test', 'bounce', 'ses_webhook');
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = await suppress('ada@acme.test', 'unsubscribe', 'unsubscribe_link');

    expect(second.id).toBe(first.id);
    // "Since when" keeps its first answer; "why right now" reflects the latest event.
    expect(second.createdAt.getTime()).toBe(first.createdAt.getTime());
    expect(second.reason).toBe('unsubscribe');
    expect(second.source).toBe('unsubscribe_link');
  });

  it('does not erase an operator note when a later call carries none', async () => {
    await suppress('ada@acme.test', 'manual', 'admin', 'Asked by phone.');
    const after = await suppress('ada@acme.test', 'bounce', 'ses_webhook');
    expect(after.notes).toBe('Asked by phone.');
  });

  it('refuses an empty address rather than storing a blank key', async () => {
    await expect(suppress('   ', 'manual', 'admin')).rejects.toThrow(/empty email/i);
    expect(await Suppression.countDocuments({})).toBe(0);
  });

  it('is enforced unique at the database, not only in the service', async () => {
    await suppress('ada@acme.test', 'manual', 'admin');
    // Bypasses the service entirely; only the unique index can stop this.
    await expect(
      Suppression.create({ emailNormalized: 'ada@acme.test', reason: 'bounce', source: 'x', notes: '' }),
    ).rejects.toMatchObject({ code: 11000 });
  });
});

/* ------------------------------------------------------------------ *
 * isSuppressed()
 * ------------------------------------------------------------------ */

describe('isSuppressed', () => {
  it('is true for a suppressed address', async () => {
    await suppress('ada@acme.test', 'complaint', 'ses_webhook');
    expect(await isSuppressed('ada@acme.test')).toBe(true);
  });

  it('is false for an address that was never suppressed', async () => {
    expect(await isSuppressed('nobody@acme.test')).toBe(false);
  });

  it.each([
    ['empty', ''],
    ['null', null],
    ['undefined', undefined],
  ] as [string, string | null | undefined][])(
    'is false for an %s address without querying a blank key',
    async (_label, value) => {
      expect(await isSuppressed(value)).toBe(false);
    },
  );
});

/* ------------------------------------------------------------------ *
 * Normalisation — must match the lead module exactly
 * ------------------------------------------------------------------ */

describe('normalisation is consistent with the lead module', () => {
  it('stores the key normalizeEmailForDedupe produces', async () => {
    const raw = '  A.D.A+promo@GoogleMail.com ';
    const row = await suppress(raw, 'unsubscribe', 'unsubscribe_link');
    expect(row.emailNormalized).toBe(normalizeEmailForDedupe(raw));
    expect(row.emailNormalized).toBe('ada@gmail.com');
  });

  it('matches regardless of case', async () => {
    await suppress('Ada@Acme.Test', 'manual', 'admin');
    expect(await isSuppressed('ada@acme.test')).toBe(true);
    expect(await isSuppressed('ADA@ACME.TEST')).toBe(true);
  });

  it('folds Gmail dots and +tags onto one row — one inbox, one complaint', async () => {
    await suppress('ada.lovelace@gmail.com', 'unsubscribe', 'unsubscribe_link');

    expect(await isSuppressed('adalovelace@gmail.com')).toBe(true);
    expect(await isSuppressed('a.d.a.lovelace+promo@gmail.com')).toBe(true);
    // googlemail.com is an alias of gmail.com; keeping both would defeat the fold.
    expect(await isSuppressed('adalovelace@googlemail.com')).toBe(true);
    expect(await Suppression.countDocuments({})).toBe(1);
  });

  it('does NOT fold dots at other providers — they are different people there', async () => {
    await suppress('ada.lovelace@acme.test', 'manual', 'admin');
    expect(await isSuppressed('adalovelace@acme.test')).toBe(false);
    expect(await isSuppressed('ada.lovelace@acme.test')).toBe(true);
  });

  it('collapses three spellings of one Gmail inbox into a single row', async () => {
    await suppress('A.D.A@gmail.com', 'bounce', 'ses');
    await suppress('ada+news@googlemail.com', 'bounce', 'ses');
    await suppress('ADA@GMAIL.COM', 'bounce', 'ses');
    expect(await Suppression.countDocuments({})).toBe(1);
  });
});

/* ------------------------------------------------------------------ *
 * unsuppress()
 * ------------------------------------------------------------------ */

describe('unsuppress', () => {
  it('removes the address and reports that it did', async () => {
    await suppress('ada@acme.test', 'manual', 'admin');
    expect(await unsuppress('ada@acme.test')).toBe(true);
    expect(await isSuppressed('ada@acme.test')).toBe(false);
    expect(await Suppression.countDocuments({})).toBe(0);
  });

  it('reports false when there was nothing to undo', async () => {
    expect(await unsuppress('nobody@acme.test')).toBe(false);
  });

  it('matches on the normalised key, so any spelling removes the row', async () => {
    await suppress('ada.lovelace@gmail.com', 'manual', 'admin');
    expect(await unsuppress('ADALOVELACE+x@googlemail.com')).toBe(true);
    expect(await Suppression.countDocuments({})).toBe(0);
  });

  it('leaves the lead emailStatus alone — only the person may re-subscribe', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test', emailStatus: 'unsubscribed' });
    await suppress('ada@acme.test', 'unsubscribe', 'unsubscribe_link');

    await unsuppress('ada@acme.test');

    const reread = await Lead.findById(lead.id).lean();
    expect(reread?.emailStatus).toBe('unsubscribed');
  });
});

/* ------------------------------------------------------------------ *
 * list() and findSuppression()
 * ------------------------------------------------------------------ */

describe('list', () => {
  beforeEach(async () => {
    for (let index = 0; index < 7; index += 1) {
      await suppress(`lead${index}@acme.test`, index % 2 === 0 ? 'bounce' : 'manual', 'seed');
    }
  });

  it('paginates', async () => {
    const page = await list({ page: 2, pageSize: 3 });
    expect(page.items).toHaveLength(3);
    expect(page).toMatchObject({ page: 2, pageSize: 3, total: 7 });
  });

  it('defaults to page 1 at 25 per page', async () => {
    const page = await list();
    expect(page).toMatchObject({ page: 1, pageSize: 25, total: 7 });
  });

  it('filters by reason', async () => {
    const page = await list({ reason: 'manual' });
    expect(page.total).toBe(3);
    expect(page.items.every((row) => row.reason === 'manual')).toBe(true);
  });

  it('clamps an absurd page size instead of returning the collection', async () => {
    expect((await list({ pageSize: 5000 })).pageSize).toBe(100);
  });
});

describe('findSuppression', () => {
  it('returns the row with its reason, for an admin screen', async () => {
    await suppress('ada@acme.test', 'complaint', 'ses_webhook', 'Marked as spam.');
    const row = await findSuppression('ADA@acme.test');
    expect(row?.reason).toBe('complaint');
    expect(row?.notes).toBe('Marked as spam.');
  });

  it('returns null when the address is not on the list', async () => {
    expect(await findSuppression('nobody@acme.test')).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

describe('suppression routes', () => {
  it('GET /suppressions lists in the one envelope', async () => {
    await suppress('ada@acme.test', 'manual', 'admin');
    const response = await request(app).get('/suppressions');

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({ email: 'ada@acme.test', reason: 'manual' });
    // The internal key name never goes out on the wire.
    expect(response.body.data[0].emailNormalized).toBeUndefined();
    expect(response.body.meta).toEqual({ page: 1, pageSize: 25, total: 1, totalPages: 1 });
  });

  it('POST /suppressions adds an address', async () => {
    const response = await request(app)
      .post('/suppressions')
      .send({ email: ' Ada@Acme.Test ', reason: 'manual', source: 'admin', notes: 'Asked by phone.' });

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({ email: 'ada@acme.test', notes: 'Asked by phone.' });
    expect(await isSuppressed('ada@acme.test')).toBe(true);
  });

  it('POST /suppressions is idempotent for a retrying webhook', async () => {
    const body = { email: 'ada@acme.test', reason: 'bounce', source: 'ses_webhook' };
    const first = await request(app).post('/suppressions').send(body);
    const second = await request(app).post('/suppressions').send(body);

    expect([first.status, second.status]).toEqual([201, 201]);
    expect(first.body.data.id).toBe(second.body.data.id);
    expect(await Suppression.countDocuments({})).toBe(1);
  });

  it('POST /suppressions reports every invalid field at once', async () => {
    const response = await request(app).post('/suppressions').send({ email: 'x', reason: 'because' });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
    const fields = (response.body.error.details as { field: string }[]).map((detail) => detail.field);
    expect(fields).toEqual(expect.arrayContaining(['email', 'reason']));
  });

  it('DELETE /suppressions/:email removes an address', async () => {
    await suppress('ada@acme.test', 'manual', 'admin');
    const response = await request(app).delete('/suppressions/ada@acme.test');

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ email: 'ada@acme.test', removed: true });
    expect(await isSuppressed('ada@acme.test')).toBe(false);
  });

  it('DELETE /suppressions/:email is 404 when the address was not on the list', async () => {
    const response = await request(app).delete('/suppressions/nobody@acme.test');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');
  });

  it.each([
    ['GET', '/suppressions'],
    ['POST', '/suppressions'],
    ['DELETE', '/suppressions/ada@acme.test'],
  ])('%s %s requires authentication', async (method, path) => {
    const response = await request(app)
      [method.toLowerCase() as 'get' | 'post' | 'delete'](path)
      .set('x-test-anonymous', '1')
      .send({});

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });
});

/* ------------------------------------------------------------------ *
 * The gate reads the real list
 * ------------------------------------------------------------------ */

describe('the eligibility gate against the real collection', () => {
  it('denies a send to a suppressed address with no fake in sight', async () => {
    await suppress('ada@acme.test', 'complaint', 'ses_webhook');

    const result = await checkEligibility({
      lead: { id: '507f1f77bcf86cd799439011', email: 'ada@acme.test', emailStatus: 'active' },
      purpose: 'transactional',
    });

    expect(result).toEqual({ allowed: false, reason: 'suppressed' });
  });

  it('allows the same send once the address is removed from the list', async () => {
    await suppress('ada@acme.test', 'manual', 'admin');
    await unsuppress('ada@acme.test');

    const result = await checkEligibility({
      lead: { id: '507f1f77bcf86cd799439011', email: 'ada@acme.test', emailStatus: 'active' },
      purpose: 'transactional',
    });

    expect(result).toEqual({ allowed: true });
  });

  it('catches a different lead sharing one suppressed Gmail inbox', async () => {
    await suppress('ada.lovelace@gmail.com', 'unsubscribe', 'unsubscribe_link');

    const result = await checkEligibility({
      lead: { id: '507f1f77bcf86cd799439011', email: 'adalovelace+new@googlemail.com', emailStatus: 'active' },
      purpose: 'transactional',
    });

    expect(result).toEqual({ allowed: false, reason: 'suppressed' });
  });
});

/* ------------------------------------------------------------------ *
 * The mailer records every denial
 * ------------------------------------------------------------------ */

describe('sendToLead records why nothing was sent', () => {
  it('writes an email_suppressed activity and never calls the provider', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });
    await suppress('ada@acme.test', 'complaint', 'ses_webhook');

    const sends: unknown[] = [];
    const result = await sendToLead({
      lead: { id: lead.id as string, email: 'ada@acme.test', emailStatus: 'active' },
      subject: 'Your audit',
      body: 'Here it is.',
      purpose: 'transactional',
      context: {
        provider: {
          name: 'exploding',
          isConfigured: () => true,
          send: async (email) => {
            sends.push(email);
            throw new Error('The provider must never be reached on a denial.');
          },
        },
      },
    });

    expect(result).toEqual({ status: 'denied', reason: 'suppressed' });
    expect(sends).toHaveLength(0);

    const entries = await LeadActivity.find({ leadId: lead._id }).lean();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.action).toBe('email_suppressed');
    expect(entries[0]?.metadata).toMatchObject({ reason: 'suppressed', purpose: 'transactional', subject: 'Your audit' });
  });

  it('denies marketing to a lead with no consent and says so on the timeline', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });

    const result = await sendToLead({
      lead: { id: lead.id as string, email: 'ada@acme.test', emailStatus: 'active' },
      subject: 'Our new retainer',
      body: 'Buy things.',
      purpose: 'marketing',
    });

    expect(result).toEqual({ status: 'denied', reason: 'no_consent' });
    const entry = await LeadActivity.findOne({ leadId: lead._id }).lean();
    expect(entry?.action).toBe('email_suppressed');
    expect(entry?.metadata).toMatchObject({ reason: 'no_consent' });
  });

  it('sends a transactional email with no consent at all and records email_sent', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });

    const result = await sendToLead({
      lead: { id: lead.id as string, email: 'ada@acme.test', emailStatus: 'active' },
      subject: 'Your audit is ready',
      body: 'Attached.',
      purpose: 'transactional',
    });

    expect(result.status).toBe('sent');
    // The noop provider is the test default — nothing left this process.
    expect(result).toMatchObject({ provider: 'noop' });

    const entry = await LeadActivity.findOne({ leadId: lead._id }).lean();
    expect(entry?.action).toBe('email_sent');
    expect(entry?.metadata).toMatchObject({ purpose: 'transactional', provider: 'noop', hasUnsubscribe: false });
  });

  it('attaches an unsubscribe link to a consented marketing send without being asked', async () => {
    const lead = await Lead.create({
      email: 'ada@acme.test',
      consent: { marketing: true, basis: 'explicit_checkbox', capturedAt: new Date(), ip: '203.0.113.9' },
    });

    let delivered: { unsubscribeUrl?: string } | null = null;
    const result = await sendToLead({
      lead: {
        id: lead.id as string,
        email: 'ada@acme.test',
        emailStatus: 'active',
        consent: { marketing: true, basis: 'explicit_checkbox', capturedAt: new Date() },
      },
      subject: 'This month at XpertPPC',
      body: 'News.',
      purpose: 'marketing',
      context: {
        provider: {
          name: 'capture',
          isConfigured: () => true,
          send: async (email) => {
            delivered = email;
            return { sent: true, messageId: 'captured-1', provider: 'capture' };
          },
        },
      },
    });

    expect(result).toMatchObject({ status: 'sent', messageId: 'captured-1' });
    expect(delivered).not.toBeNull();
    expect((delivered as unknown as { unsubscribeUrl: string }).unsubscribeUrl).toBe(
      buildUnsubscribeUrl(lead.id as string),
    );
  });

  it('records email_failed when the provider refuses, with the retryable flag', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });

    const result = await sendToLead({
      lead: { id: lead.id as string, email: 'ada@acme.test', emailStatus: 'active' },
      subject: 'Your audit',
      body: 'Attached.',
      purpose: 'transactional',
      context: {
        provider: {
          name: 'broken',
          isConfigured: () => true,
          send: async () => ({ sent: false, reason: '451 greylisted', retryable: true, provider: 'broken' }),
        },
      },
    });

    expect(result).toEqual({ status: 'failed', reason: '451 greylisted', retryable: true, provider: 'broken' });
    const entry = await LeadActivity.findOne({ leadId: lead._id }).lean();
    expect(entry?.action).toBe('email_failed');
    expect(entry?.metadata).toMatchObject({ reason: '451 greylisted', retryable: true });
  });

  it('survives a provider that throws, and still writes email_failed', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });

    const result = await sendToLead({
      lead: { id: lead.id as string, email: 'ada@acme.test', emailStatus: 'active' },
      subject: 'Your audit',
      body: 'Attached.',
      purpose: 'transactional',
      context: {
        provider: {
          name: 'exploding',
          isConfigured: () => true,
          send: async () => {
            throw new Error('socket hang up');
          },
        },
      },
    });

    expect(result).toMatchObject({ status: 'failed', reason: 'socket hang up', retryable: false });
    const entry = await LeadActivity.findOne({ leadId: lead._id }).lean();
    expect(entry?.action).toBe('email_failed');
    expect(entry?.metadata).toMatchObject({ threw: true });
  });
});

/* ------------------------------------------------------------------ *
 * The unsubscribe route feeds the list
 * ------------------------------------------------------------------ */

describe('GET /unsubscribe/:leadId', () => {
  it('unsubscribes, suppresses and records, then confirms', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });
    const url = new URL(buildUnsubscribeUrl(lead.id as string));

    const response = await request(app).get(`${url.pathname}${url.search}`);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/html/);
    expect(response.text).toContain('You have been unsubscribed');
    // The page must not echo the address back; it is a public URL.
    expect(response.text).not.toContain('ada@acme.test');

    expect((await Lead.findById(lead.id).lean())?.emailStatus).toBe('unsubscribed');
    expect(await isSuppressed('ada@acme.test')).toBe(true);

    const entry = await LeadActivity.findOne({ leadId: lead._id }).lean();
    expect(entry?.action).toBe('unsubscribed');
    expect(entry?.metadata).toMatchObject({ source: 'unsubscribe_link' });
  });

  it('is idempotent — a second click confirms without a second activity entry', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });
    const url = new URL(buildUnsubscribeUrl(lead.id as string));
    const path = `${url.pathname}${url.search}`;

    await request(app).get(path);
    const second = await request(app).get(path);

    expect(second.status).toBe(200);
    expect(await LeadActivity.countDocuments({ leadId: lead._id, action: 'unsubscribed' })).toBe(1);
    expect(await Suppression.countDocuments({})).toBe(1);
  });

  it('rejects a tampered token without revealing anything', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });
    const response = await request(app).get(`/unsubscribe/${lead.id}?token=${'0'.repeat(64)}`);

    expect(response.status).toBe(400);
    expect(response.text).toContain('This link is not valid');
    // Nothing happened to the lead or the list.
    expect((await Lead.findById(lead.id).lean())?.emailStatus).toBe('active');
    expect(await Suppression.countDocuments({})).toBe(0);
  });

  it('answers identically for a real lead and one that does not exist', async () => {
    const real = await Lead.create({ email: 'ada@acme.test' });
    const ghost = new mongoose.Types.ObjectId().toString();

    const badForReal = await request(app).get(`/unsubscribe/${real.id}?token=${'f'.repeat(64)}`);
    const badForGhost = await request(app).get(`/unsubscribe/${ghost}?token=${'f'.repeat(64)}`);

    expect(badForReal.status).toBe(badForGhost.status);
    expect(badForReal.text).toBe(badForGhost.text);
  });

  it('refuses a missing token', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });
    const response = await request(app).get(`/unsubscribe/${lead.id}`);
    expect(response.status).toBe(400);
    expect((await Lead.findById(lead.id).lean())?.emailStatus).toBe('active');
  });

  it('closes the loop: an unsubscribed lead is then refused by the gate', async () => {
    const lead = await Lead.create({ email: 'ada@acme.test' });
    const url = new URL(buildUnsubscribeUrl(lead.id as string));
    await request(app).get(`${url.pathname}${url.search}`);

    const reread = await Lead.findById(lead.id).lean();
    const result = await checkEligibility({
      lead: { id: lead.id as string, email: 'ada@acme.test', emailStatus: reread?.emailStatus ?? 'active' },
      purpose: 'transactional',
    });

    expect(result).toEqual({ allowed: false, reason: 'unsubscribed' });
  });
});
