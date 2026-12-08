import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';

/**
 * Guards the mounted route surface itself.
 *
 * This file exists because `/api/v1/leads` shipped UNAUTHENTICATED: the lead and
 * activity routers were written in Phase 1, before auth existed, and nothing
 * re-checked them once it did. Every other private router had `requireAuth`
 * inside it, so the gap was invisible from any single module's tests.
 *
 * These assertions are deliberately about the app as a whole.
 */
const app = createApp();

const PRIVATE_ROUTES: [string, string][] = [
  ['get', '/api/v1/leads'],
  ['post', '/api/v1/leads'],
  ['get', '/api/v1/leads/aaaaaaaaaaaaaaaaaaaaaaaa'],
  ['get', '/api/v1/leads/aaaaaaaaaaaaaaaaaaaaaaaa/activity'],
  ['get', '/api/v1/automations'],
  ['post', '/api/v1/automations'],
  ['get', '/api/v1/suppressions'],
  ['get', '/api/v1/api-keys'],
  ['post', '/api/v1/api-keys'],
  ['get', '/api/v1/reports/overview'],
  ['get', '/api/v1/reports/leads/sources'],
  ['get', '/api/v1/reports/email'],
  ['get', '/api/v1/reports/queue'],
];

describe('mounted route surface', () => {
  it.each(PRIVATE_ROUTES)('%s %s requires authentication', async (method, path) => {
    const response = await (request(app) as unknown as Record<string, (p: string) => request.Test>)[method]!(path);
    // 401 specifically: a 404 would mean the route is missing, and a 200 would
    // mean lead data is readable by anyone who can reach the port.
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('unauthorized');
  });

  it('leaves the public surface public', async () => {
    // Capture is the only write path a stranger may reach, and it is rate-limited.
    const capture = await request(app).post('/api/v1/capture').send({});
    expect(capture.status).toBe(400);
    expect(capture.body.error.code).toBe('validation_error');

    // Health endpoints must never require auth or a database.
    await request(app).get('/health').expect(200);
  });

  it('serves unsubscribe from the root, not /api/v1', async () => {
    // The URL is baked into emails already in inboxes; it cannot be moved later.
    const rooted = await request(app).get('/unsubscribe/aaaaaaaaaaaaaaaaaaaaaaaa?token=bad');
    expect(rooted.status).not.toBe(404);

    // Not served under /api/v1. It falls through to the auth gate there, so the
    // assertion is "never handled as an unsubscribe" rather than a literal 404.
    const nested = await request(app).get('/api/v1/unsubscribe/aaaaaaaaaaaaaaaaaaaaaaaa?token=bad');
    expect([401, 404]).toContain(nested.status);
  });
});
