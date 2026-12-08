import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import {
  buildUnsubscribeUrl,
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from '../../src/modules/mail/unsubscribe';

/**
 * The token is the only authorisation on a public route. If verification can be
 * tricked, anyone can unsubscribe anyone; if it throws, the route 500s instead
 * of rejecting. Both are tested here.
 */

const LEAD_A = '507f1f77bcf86cd799439011';
const LEAD_B = '507f191e810c19729de860ea';

describe('signUnsubscribeToken', () => {
  it('produces a 64-character hex SHA-256 digest', () => {
    const token = signUnsubscribeToken(LEAD_A);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic for the same lead', () => {
    expect(signUnsubscribeToken(LEAD_A)).toBe(signUnsubscribeToken(LEAD_A));
  });

  it('differs per lead', () => {
    expect(signUnsubscribeToken(LEAD_A)).not.toBe(signUnsubscribeToken(LEAD_B));
  });

  it('is an HMAC over the lead id keyed with UNSUBSCRIBE_SECRET, not JWT_SECRET', () => {
    const expected = createHmac('sha256', env.UNSUBSCRIBE_SECRET).update(LEAD_A).digest('hex');
    expect(signUnsubscribeToken(LEAD_A)).toBe(expected);

    const wrongKey = createHmac('sha256', env.JWT_SECRET).update(LEAD_A).digest('hex');
    expect(signUnsubscribeToken(LEAD_A)).not.toBe(wrongKey);
  });
});

describe('verifyUnsubscribeToken — round trip', () => {
  it('accepts the token it just produced', () => {
    expect(verifyUnsubscribeToken(LEAD_A, signUnsubscribeToken(LEAD_A))).toBe(true);
  });

  it('accepts the token embedded in the generated URL', () => {
    const url = new URL(buildUnsubscribeUrl(LEAD_A));
    expect(verifyUnsubscribeToken(LEAD_A, url.searchParams.get('token'))).toBe(true);
  });

  it('keeps working with no expiry — an email can sit in an inbox for years', () => {
    // There is no timestamp in the token by design, so there is nothing that
    // could age out. Asserted as a regression guard: if someone later adds an
    // expiry, this test is where the decision gets re-argued.
    const token = signUnsubscribeToken(LEAD_A);
    expect(token).not.toContain('.');
    expect(token).toHaveLength(64);
    expect(verifyUnsubscribeToken(LEAD_A, token)).toBe(true);
  });
});

describe('verifyUnsubscribeToken — rejection', () => {
  it('rejects a token signed for a different lead', () => {
    expect(verifyUnsubscribeToken(LEAD_B, signUnsubscribeToken(LEAD_A))).toBe(false);
    expect(verifyUnsubscribeToken(LEAD_A, signUnsubscribeToken(LEAD_B))).toBe(false);
  });

  it('rejects a tampered token of the correct length', () => {
    const token = signUnsubscribeToken(LEAD_A);
    const first = token[0] as string;
    const flipped = (first === 'a' ? 'b' : 'a') + token.slice(1);
    expect(flipped).toHaveLength(token.length);
    expect(verifyUnsubscribeToken(LEAD_A, flipped)).toBe(false);
  });

  it('rejects a token with its last character changed', () => {
    const token = signUnsubscribeToken(LEAD_A);
    const last = token[token.length - 1] as string;
    const flipped = token.slice(0, -1) + (last === '0' ? '1' : '0');
    expect(verifyUnsubscribeToken(LEAD_A, flipped)).toBe(false);
  });

  it('rejects a truncated token WITHOUT throwing — timingSafeEqual would', () => {
    // crypto.timingSafeEqual throws on unequal buffer lengths. The length guard
    // in front of it is what turns a 500 into a clean rejection.
    const token = signUnsubscribeToken(LEAD_A);
    expect(() => verifyUnsubscribeToken(LEAD_A, token.slice(0, 32))).not.toThrow();
    expect(verifyUnsubscribeToken(LEAD_A, token.slice(0, 32))).toBe(false);
  });

  it('rejects an over-long token without throwing', () => {
    const token = signUnsubscribeToken(LEAD_A);
    expect(() => verifyUnsubscribeToken(LEAD_A, `${token}00`)).not.toThrow();
    expect(verifyUnsubscribeToken(LEAD_A, `${token}00`)).toBe(false);
  });

  it.each([
    ['an empty string', ''],
    ['null', null],
    ['undefined', undefined],
  ])('rejects %s', (_label, token) => {
    expect(verifyUnsubscribeToken(LEAD_A, token)).toBe(false);
  });

  it('rejects a non-string token without throwing', () => {
    const notAString = { toString: () => signUnsubscribeToken(LEAD_A) } as unknown as string;
    expect(() => verifyUnsubscribeToken(LEAD_A, notAString)).not.toThrow();
    expect(verifyUnsubscribeToken(LEAD_A, notAString)).toBe(false);
  });

  it('rejects a token signed with the wrong secret', () => {
    const forged = createHmac('sha256', 'an-attacker-guess-at-least-32-characters').update(LEAD_A).digest('hex');
    expect(verifyUnsubscribeToken(LEAD_A, forged)).toBe(false);
  });

  it('is not fooled by case folding of the hex digest', () => {
    const token = signUnsubscribeToken(LEAD_A);
    expect(verifyUnsubscribeToken(LEAD_A, token.toUpperCase())).toBe(false);
  });
});

describe('buildUnsubscribeUrl', () => {
  it('builds an absolute URL on API_PUBLIC_URL so it resolves from a mail client', () => {
    const url = buildUnsubscribeUrl(LEAD_A);
    expect(url.startsWith(env.API_PUBLIC_URL.replace(/\/+$/, ''))).toBe(true);
    expect(url).toContain(`/unsubscribe/${LEAD_A}?token=`);
  });

  it('does not double the slash when API_PUBLIC_URL has a trailing one', () => {
    // The replace() guard is what prevents `.../`+`/unsubscribe`.
    const url = buildUnsubscribeUrl(LEAD_A);
    expect(url).not.toContain('//unsubscribe');
  });

  it('produces a URL whose token verifies for that lead and no other', () => {
    const token = new URL(buildUnsubscribeUrl(LEAD_A)).searchParams.get('token');
    expect(verifyUnsubscribeToken(LEAD_A, token)).toBe(true);
    expect(verifyUnsubscribeToken(LEAD_B, token)).toBe(false);
  });
});
