import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';

const app = createApp();

describe('phase 0 foundation', () => {
  it('reports liveness without touching the database', async () => {
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('ok');
  });

  it('reports readiness as 503 while the database is disconnected', async () => {
    const response = await request(app).get('/ready');
    expect(response.status).toBe(503);
    expect(response.body.data.ready).toBe(false);
  });

  it('returns the one error envelope for an unknown route', async () => {
    const response = await request(app).get('/nope');
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('not_found');
    expect(response.body.error.requestId).toBeTruthy();
  });

  it('echoes a request id on every response', async () => {
    const response = await request(app).get('/health').set('x-request-id', 'trace-me');
    expect(response.headers['x-request-id']).toBe('trace-me');
  });
});
