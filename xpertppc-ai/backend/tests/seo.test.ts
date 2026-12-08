import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { assertPublicUrl, UnsafeUrlError } from '../src/security/public-url';

const app = createApp();

describe('audit URL guard', () => {
  it.each(['http://localhost/admin', 'http://127.0.0.1/', 'http://10.0.0.5/', 'http://192.168.1.1/', 'http://169.254.169.254/', 'http://[::1]/'])(
    'blocks %s',
    (url) => {
      expect(() => assertPublicUrl(url)).toThrow(UnsafeUrlError);
    },
  );

  it('accepts a public https address and rejects other schemes', () => {
    expect(assertPublicUrl('https://example.com/page').hostname).toBe('example.com');
    expect(() => assertPublicUrl('file:///etc/passwd')).toThrow(UnsafeUrlError);
    expect(() => assertPublicUrl('not a url')).toThrow(UnsafeUrlError);
  });

  it('rejects a private address before any audit runs', async () => {
    const response = await request(app).post('/api/v1/seo/audit').send({ url: 'http://169.254.169.254/latest/meta-data' });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/private network/);
  });
});
