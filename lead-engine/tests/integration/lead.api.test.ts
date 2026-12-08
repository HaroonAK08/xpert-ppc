import express, { type Express } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { errorHandler, notFoundHandler } from '../../src/http/middleware/error-handler';
import { requestId } from '../../src/http/middleware/request-id';
import { Lead } from '../../src/modules/lead/lead.model';
import { buildLeadRouter } from '../../src/modules/lead/lead.routes';

let mongo: MongoMemoryServer;
let app: Express;

type Change = { type: string; leadId: string; detail: Record<string, unknown> };
const changes: Change[] = [];

/** Only this module's router: a failure here cannot be the rest of the app. */
function buildTestApp(): Express {
  const instance = express();
  instance.use(requestId);
  instance.use(express.json());
  instance.use(
    buildLeadRouter({
      onChange: async (change) => {
        changes.push(change);
      },
    }),
  );
  instance.use(notFoundHandler);
  instance.use(errorHandler);
  return instance;
}

async function createLead(body: Record<string, unknown>) {
  return request(app).post('/leads').send(body);
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { dbName: 'lead_api_test' });
  // The partial unique index is the thing under test below; build it explicitly
  // rather than racing mongoose's background index creation.
  await Lead.syncIndexes();
  app = buildTestApp();
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Lead.deleteMany({});
  changes.length = 0;
});

describe('POST /leads', () => {
  it('creates a lead and returns it in the one envelope', async () => {
    const response = await createLead({
      name: '  Ada Lovelace ',
      email: ' A.D.A+promo@GoogleMail.com ',
      phone: '0300 1234567',
      company: 'Acme',
      message: 'We need a Google Ads audit.',
      source: 'toolkit',
      sourceDetail: 'audit-form',
      utm: { source: 'google', campaign: 'brand' },
      tags: [' Priority '],
    });

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      name: 'Ada Lovelace',
      email: 'a.d.a+promo@googlemail.com',
      status: 'new',
      qualification: 'unreviewed',
      source: 'toolkit',
      tags: ['priority'],
      ownerId: null,
      convertedAt: null,
    });
    expect(response.body.data.id).toMatch(/^[0-9a-f]{24}$/);
    expect(typeof response.body.data.createdAt).toBe('string');
    expect(response.body.data.firstTouchAt).toBeTruthy();
    // Internal dedupe keys never go out on the wire.
    expect(response.body.data.emailNormalized).toBeUndefined();

    const stored = await Lead.findById(response.body.data.id).lean();
    expect(stored?.emailNormalized).toBe('ada@gmail.com');
    expect(stored?.phoneNormalized).toBe('+923001234567');

    expect(changes).toEqual([
      {
        type: 'lead_created',
        leadId: response.body.data.id,
        detail: { source: 'toolkit', sourceDetail: 'audit-form' },
      },
    ]);
  });

  it('rejects a second lead with the same external id from the same source', async () => {
    const first = await createLead({ email: 'a@acme.test', source: 'import', externalId: 'crm-1' });
    expect(first.status).toBe(201);

    const duplicate = await createLead({ email: 'b@acme.test', source: 'import', externalId: 'crm-1' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('conflict');
    expect(duplicate.body.error.requestId).toBeTruthy();
  });

  it('enforces the duplicate at the database, not only in the service', async () => {
    await createLead({ email: 'a@acme.test', source: 'import', externalId: 'crm-1' });
    // Bypasses the service entirely; only the unique index can stop this.
    await expect(
      Lead.create({ email: 'c@acme.test', source: 'import', externalId: 'crm-1' }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('allows the same external id under a different source', async () => {
    // The index is compound, not a bare unique on externalId: two systems may
    // legitimately number their records 'crm-1'.
    const fromImport = await createLead({ email: 'a@acme.test', source: 'import', externalId: 'crm-1' });
    const fromApi = await createLead({ email: 'b@acme.test', source: 'api', externalId: 'crm-1' });

    expect([fromImport.status, fromApi.status]).toEqual([201, 201]);
    expect(fromImport.body.data.externalId).toBe('crm-1');
    expect(fromApi.body.data.externalId).toBe('crm-1');
    expect(await Lead.countDocuments({ externalId: 'crm-1' })).toBe(2);
  });

  it('lets any number of leads carry no external id', async () => {
    const first = await createLead({ email: 'a@acme.test', source: 'website' });
    const second = await createLead({ email: 'b@acme.test', source: 'website' });
    expect([first.status, second.status]).toEqual([201, 201]);
  });

  it('returns every invalid field at once, not just the first', async () => {
    const response = await createLead({
      email: 'not-an-address',
      name: 'x'.repeat(200),
      source: 'carrier-pigeon',
      status: 'maybe',
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
    const fields = (response.body.error.details as { field: string }[]).map((detail) => detail.field);
    expect(fields).toEqual(expect.arrayContaining(['email', 'name', 'source', 'status']));
    expect(fields.length).toBeGreaterThanOrEqual(4);
  });

  it('accepts a starting status on create, for imported leads already in flight', async () => {
    const response = await createLead({ email: 'seed@acme.test', status: 'contacted' });
    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe('contacted');
  });
});

describe('GET /leads', () => {
  beforeEach(async () => {
    for (let index = 0; index < 7; index += 1) {
      await createLead({
        email: `lead${index}@acme.test`,
        company: index % 2 === 0 ? 'Acme' : 'Globex',
        source: 'website',
      });
    }
    changes.length = 0;
  });

  it('paginates and reports the pagination meta', async () => {
    const response = await request(app).get('/leads').query({ page: 2, pageSize: 3 });
    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(3);
    expect(response.body.meta).toEqual({ page: 2, pageSize: 3, total: 7, totalPages: 3 });
  });

  it('defaults the page and page size when none are given', async () => {
    const response = await request(app).get('/leads');
    expect(response.body.meta).toMatchObject({ page: 1, pageSize: 25, total: 7 });
  });

  it('filters by status', async () => {
    const seed = await request(app).get('/leads').query({ pageSize: 1 });
    await request(app).post(`/leads/${seed.body.data[0].id}/status`).send({ status: 'contacted' });

    const response = await request(app).get('/leads').query({ status: 'contacted' });
    expect(response.body.meta.total).toBe(1);
    expect(response.body.data[0].status).toBe('contacted');
  });

  it('searches the text index', async () => {
    const response = await request(app).get('/leads').query({ search: 'Globex' });
    expect(response.body.meta.total).toBe(3);
  });

  it('rejects an out-of-range page size', async () => {
    const response = await request(app).get('/leads').query({ pageSize: 5000 });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
  });
});

describe('GET /leads/:id', () => {
  it('returns 404 for a lead that does not exist', async () => {
    const response = await request(app).get(`/leads/${new mongoose.Types.ObjectId().toString()}`);
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');
  });

  it('returns 400 for an id that is not an object id', async () => {
    const response = await request(app).get('/leads/not-an-id');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
  });
});

describe('PATCH /leads/:id', () => {
  it('applies the patch and reports what actually changed', async () => {
    const created = await createLead({ email: 'ada@acme.test', name: 'Ada', company: 'Acme' });
    changes.length = 0;

    const response = await request(app)
      .patch(`/leads/${created.body.data.id}`)
      .send({ name: 'Ada L', company: 'Acme', message: 'Call me.' });

    expect(response.status).toBe(200);
    expect(response.body.data.name).toBe('Ada L');
    expect([...response.body.meta.changed].sort()).toEqual(['message', 'name']);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.type).toBe('lead_updated');
  });

  it('refuses to move status through the general patch route', async () => {
    const created = await createLead({ email: 'ada@acme.test' });
    const response = await request(app)
      .patch(`/leads/${created.body.data.id}`)
      .send({ status: 'converted' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
  });
});

describe('status and qualification are separate endpoints', () => {
  it('converts a lead and stamps convertedAt', async () => {
    const created = await createLead({ email: 'ada@acme.test' });
    const id = created.body.data.id as string;
    changes.length = 0;

    const response = await request(app).post(`/leads/${id}/status`).send({ status: 'converted' });

    expect(response.status).toBe(200);
    expect(response.body.meta).toMatchObject({ from: 'new', to: 'converted', changed: true });
    expect(response.body.data.status).toBe('converted');
    expect(response.body.data.convertedAt).toBeTruthy();
    expect(response.body.data.qualification).toBe('unreviewed');
    expect(changes[0]).toMatchObject({ type: 'status_changed', detail: { from: 'new', to: 'converted' } });
  });

  it('marks a converted lead as spam without rewriting its pipeline history', async () => {
    const created = await createLead({ email: 'ada@acme.test' });
    const id = created.body.data.id as string;
    await request(app).post(`/leads/${id}/status`).send({ status: 'converted' });
    const convertedAt = (await request(app).get(`/leads/${id}`)).body.data.convertedAt;
    changes.length = 0;

    const response = await request(app).post(`/leads/${id}/qualification`).send({ qualification: 'spam' });

    expect(response.status).toBe(200);
    expect(response.body.meta).toMatchObject({ from: 'unreviewed', to: 'spam' });
    expect(response.body.data.qualification).toBe('spam');
    expect(response.body.data.status).toBe('converted');
    expect(response.body.data.convertedAt).toBe(convertedAt);
    expect(changes[0]?.type).toBe('qualification_changed');
  });

  it('rejects a status value that is not in the contract', async () => {
    const created = await createLead({ email: 'ada@acme.test' });
    const response = await request(app)
      .post(`/leads/${created.body.data.id}/status`)
      .send({ status: 'nearly_sold' });
    expect(response.status).toBe(400);
  });
});

describe('POST /leads/:id/owner', () => {
  it('assigns and unassigns an owner, reporting the previous holder', async () => {
    const created = await createLead({ email: 'ada@acme.test' });
    const id = created.body.data.id as string;
    const owner = new mongoose.Types.ObjectId().toString();

    const assigned = await request(app).post(`/leads/${id}/owner`).send({ ownerId: owner });
    expect(assigned.status).toBe(200);
    expect(assigned.body.meta).toMatchObject({ previousOwnerId: null, ownerId: owner });
    expect(assigned.body.data.ownerId).toBe(owner);

    const cleared = await request(app).post(`/leads/${id}/owner`).send({ ownerId: null });
    expect(cleared.body.meta).toMatchObject({ previousOwnerId: owner, ownerId: null });
    expect(cleared.body.data.ownerId).toBeNull();
  });
});

describe('DELETE /leads/:id', () => {
  it('deletes a lead and then reports it missing', async () => {
    const created = await createLead({ email: 'ada@acme.test' });
    const id = created.body.data.id as string;

    const deleted = await request(app).delete(`/leads/${id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.data).toEqual({ id, deleted: true });

    expect((await request(app).delete(`/leads/${id}`)).status).toBe(404);
    expect((await request(app).get(`/leads/${id}`)).status).toBe(404);
  });
});
