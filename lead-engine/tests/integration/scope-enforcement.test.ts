import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { createApiKeyService } from '../../src/modules/apikey';

/**
 * API key scopes were issued, stored, validated on write — and never enforced.
 * A key minted for the toolkit form carried `capture:write` only, yet could read
 * every lead's personal data, delete records, and author automation rules that
 * send email. The scope vocabulary was decoration.
 */
let mongo: MongoMemoryServer;
const app = createApp();
let captureOnly = '';
let fullAccess = '';

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const service = createApiKeyService();
  captureOnly = (await service.issueKey({ label: 'toolkit form', scopes: ['capture:write'] })).key;
  fullAccess = (await service.issueKey({ label: 'admin tooling', scopes: ['leads:read', 'leads:write'] })).key;
}, 90_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe('api key scope enforcement', () => {
  it('lets a capture-only key do the one thing it was issued for', async () => {
    const response = await request(app)
      .post('/api/v1/capture')
      .set('x-api-key', captureOnly)
      .send({ name: 'Ada', email: 'scope@example.com', service: 'SEO', sourceTool: 'google-ads' });
    expect([201, 429]).toContain(response.status);
  });

  it.each([
    ['get', '/api/v1/leads'],
    ['get', '/api/v1/reports/overview'],
  ])('refuses a capture-only key on %s %s', async (method, path) => {
    const response = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[method]!(path)
      .set('x-api-key', captureOnly);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('forbidden');
  });

  it.each([
    ['get', '/api/v1/automations'],
    ['get', '/api/v1/suppressions'],
    ['get', '/api/v1/sequences'],
  ])('refuses a capture-only key on %s %s', async (method, path) => {
    const response = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[method]!(path)
      .set('x-api-key', captureOnly);
    expect(response.status).toBe(403);
  });

  it('admits a key that holds the right scopes', async () => {
    const response = await request(app).get('/api/v1/leads').set('x-api-key', fullAccess);
    expect(response.status).toBe(200);
  });

  it('still refuses an unknown key outright', async () => {
    const response = await request(app).get('/api/v1/leads').set('x-api-key', 'lek_not_a_real_key');
    expect(response.status).toBe(401);
  });
});
