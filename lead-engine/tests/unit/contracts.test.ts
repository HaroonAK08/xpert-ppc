import { describe, expect, it } from 'vitest';
import { backoffMs, DEFAULT_MAX_ATTEMPTS } from '../../src/contracts/queue';
import { hasScope } from '../../src/contracts/auth';
import { LEAD_QUALIFICATIONS, LEAD_STATUSES } from '../../src/contracts/enums';
import { MAX_EVENT_DEPTH } from '../../src/contracts/events';

describe('shared contracts', () => {
  it('keeps pipeline status and qualification as separate axes', () => {
    // No value may appear in both, or the two axes would collapse into one.
    const overlap = LEAD_STATUSES.filter((s) => (LEAD_QUALIFICATIONS as readonly string[]).includes(s));
    expect(overlap).toEqual([]);
  });

  it('backs off exponentially and caps at ten hours', () => {
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(2)).toBe(300_000);
    expect(backoffMs(3)).toBe(1_500_000);
    expect(backoffMs(DEFAULT_MAX_ATTEMPTS + 10)).toBe(10 * 60 * 60 * 1000);
  });

  it('bounds event chain depth so automations cannot loop forever', () => {
    expect(MAX_EVENT_DEPTH).toBeGreaterThan(0);
    expect(MAX_EVENT_DEPTH).toBeLessThanOrEqual(10);
  });

  it('grants users everything and limits api keys to their scopes', () => {
    const user = { kind: 'user', userId: '1', email: 'a@b.c', name: 'A', role: 'viewer' } as const;
    const key = { kind: 'api_key', keyId: '1', label: 'toolkit', scopes: ['capture:write'] } as const;
    expect(hasScope(user, 'leads:write')).toBe(true);
    expect(hasScope(key, 'capture:write')).toBe(true);
    expect(hasScope(key, 'leads:write')).toBe(false);
    expect(hasScope(undefined, 'capture:write')).toBe(false);
  });
});
