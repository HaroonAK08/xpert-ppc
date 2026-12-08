import { describe, expect, it, vi } from 'vitest';
import {
  CONSENT_BASES,
  DENY_REASONS,
  NO_CONSENT,
  type ConsentRecord,
  type DenyReason,
  type EmailStatus,
} from '../../src/contracts';
import {
  checkEligibility,
  isPlaceholderAddress,
  isValidAddressFormat,
  PLACEHOLDER_DOMAINS,
  toConsentRecord,
  type ConsentLike,
  type EligibilityInput,
  type EligibilityLead,
} from '../../src/modules/mail/eligibility';

/**
 * The gate is the only thing standing between this system and emailing someone
 * who asked not to be emailed. Every deny reason, every ordering decision and
 * the whole consent rule are asserted here.
 */

const LEAD_ID = '507f1f77bcf86cd799439011';

/** Never touches a database; the suppression read is injected. */
function deps(suppressed = false) {
  return { isSuppressed: vi.fn(async () => suppressed) };
}

function lead(overrides: Partial<EligibilityLead> = {}): EligibilityLead {
  return {
    id: LEAD_ID,
    email: 'ada@acme.test',
    emailStatus: 'active',
    consent: undefined,
    ...overrides,
  };
}

const VALID_MARKETING_CONSENT: ConsentRecord = {
  marketing: true,
  basis: 'explicit_checkbox',
  capturedAt: new Date('2026-01-15T10:00:00.000Z'),
  ip: '203.0.113.9',
  source: 'audit-form',
};

async function gate(input: Partial<EligibilityInput>, suppressed = false) {
  return checkEligibility(
    { lead: lead(), purpose: 'transactional', ...input } as EligibilityInput,
    deps(suppressed),
  );
}

function expectDeny(result: Awaited<ReturnType<typeof gate>>, reason: DenyReason): void {
  expect(result).toEqual({ allowed: false, reason });
}

/* ------------------------------------------------------------------ *
 * 1. lead_missing
 * ------------------------------------------------------------------ */

describe('1. lead_missing', () => {
  it('denies when there is no lead', async () => {
    expectDeny(await gate({ lead: null }), 'lead_missing');
  });

  it('wins over every other condition, because there is nothing left to check', async () => {
    expectDeny(
      await gate({ lead: null, purpose: 'marketing', alreadySent: true, enrollmentActive: false }, true),
      'lead_missing',
    );
  });
});

/* ------------------------------------------------------------------ *
 * 2. no_address
 * ------------------------------------------------------------------ */

describe('2. no_address', () => {
  it.each([
    ['empty string', ''],
    ['whitespace only', '   '],
    ['null', null],
    ['undefined', undefined],
  ])('denies when the email is %s', async (_label, email) => {
    expectDeny(await gate({ lead: lead({ email }) }), 'no_address');
  });

  it('is checked before the email status', async () => {
    expectDeny(await gate({ lead: lead({ email: '', emailStatus: 'bounced' }) }), 'no_address');
  });

  it('does not reach the suppression list when there is no address to look up', async () => {
    const suppression = deps(true);
    await checkEligibility({ lead: lead({ email: '' }), purpose: 'transactional' }, suppression);
    expect(suppression.isSuppressed).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ *
 * 3. placeholder_address
 * ------------------------------------------------------------------ */

describe('3. placeholder_address', () => {
  it.each(PLACEHOLDER_DOMAINS)('denies an address at @%s', async (domain) => {
    expectDeny(await gate({ lead: lead({ email: `lead-42@${domain}` }) }), 'placeholder_address');
  });

  it('is case-insensitive on the domain', async () => {
    expectDeny(await gate({ lead: lead({ email: 'x@PLACEHOLDER.LOCAL' }) }), 'placeholder_address');
  });

  it('is checked before the format rule, because placeholders are well-formed', async () => {
    // If the format check ran first it would pass these straight through.
    expect(isValidAddressFormat('lead-42@placeholder.local')).toBe(true);
    expectDeny(await gate({ lead: lead({ email: 'lead-42@placeholder.local' }) }), 'placeholder_address');
  });

  it('does not reject a real address that merely contains the word', async () => {
    expect(isPlaceholderAddress('placeholder@acme.test')).toBe(false);
    expect(await gate({ lead: lead({ email: 'placeholder@acme.test' }) })).toEqual({ allowed: true });
  });
});

/* ------------------------------------------------------------------ *
 * 4. invalid_address
 * ------------------------------------------------------------------ */

describe('4. invalid_address', () => {
  it.each([
    ['no at sign', 'not-an-address'],
    ['no domain', 'ada@'],
    ['no local part', '@acme.test'],
    ['no top-level domain', 'ada@localhost'],
    ['an internal space', 'ada lovelace@acme.test'],
    ['a comma', 'ada,b@acme.test'],
    ['a trailing dot in the domain', 'ada@acme.'],
    ['two at signs with a space', 'a@b @c.test'],
  ])('denies an address with %s', async (_label, email) => {
    expectDeny(await gate({ lead: lead({ email }) }), 'invalid_address');
  });

  it('denies an address longer than 254 characters', async () => {
    const email = `${'a'.repeat(250)}@acme.test`;
    expectDeny(await gate({ lead: lead({ email }) }), 'invalid_address');
  });

  it.each([
    'ada@acme.test',
    'ada.lovelace+promo@googlemail.com',
    'a_b-c@sub.domain.co.uk',
    "o'brien@acme.test",
  ])('accepts the real address %s', async (email) => {
    expect(await gate({ lead: lead({ email }) })).toEqual({ allowed: true });
  });

  it('trims surrounding whitespace rather than calling it invalid', async () => {
    expect(await gate({ lead: lead({ email: '  ada@acme.test  ' }) })).toEqual({ allowed: true });
  });

  it('is checked before the email status', async () => {
    expectDeny(await gate({ lead: lead({ email: 'broken', emailStatus: 'bounced' }) }), 'invalid_address');
  });
});

/* ------------------------------------------------------------------ *
 * 5. emailStatus
 * ------------------------------------------------------------------ */

describe('5. emailStatus', () => {
  it.each([
    ['unsubscribed', 'unsubscribed'],
    ['bounced', 'bounced'],
    ['complained', 'complained'],
  ] as [EmailStatus, DenyReason][])('denies a %s address with the matching reason', async (status, reason) => {
    expectDeny(await gate({ lead: lead({ emailStatus: status }) }), reason);
  });

  it('allows an active address', async () => {
    expect(await gate({ lead: lead({ emailStatus: 'active' }) })).toEqual({ allowed: true });
  });

  it('refuses a transactional send to an unsubscribed address too', async () => {
    // Consent is not the only rule. A bounced or unsubscribed address must not
    // be written to at all, whatever the purpose.
    expectDeny(await gate({ lead: lead({ emailStatus: 'unsubscribed' }), purpose: 'transactional' }), 'unsubscribed');
  });

  it('is checked before the suppression list, as it is the more specific answer', async () => {
    expectDeny(await gate({ lead: lead({ emailStatus: 'unsubscribed' }) }, true), 'unsubscribed');
  });

  it('does not perform the suppression read once the status has already denied', async () => {
    const suppression = deps(true);
    await checkEligibility({ lead: lead({ emailStatus: 'bounced' }), purpose: 'transactional' }, suppression);
    expect(suppression.isSuppressed).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ *
 * 6. suppressed
 * ------------------------------------------------------------------ */

describe('6. suppressed', () => {
  it('denies an address on the suppression list', async () => {
    expectDeny(await gate({}, true), 'suppressed');
  });

  it('denies a transactional send to a suppressed address', async () => {
    expectDeny(await gate({ purpose: 'transactional' }, true), 'suppressed');
  });

  it('passes the trimmed address to the suppression lookup', async () => {
    const suppression = deps(false);
    await checkEligibility({ lead: lead({ email: '  Ada@Acme.test ' }), purpose: 'transactional' }, suppression);
    expect(suppression.isSuppressed).toHaveBeenCalledWith('Ada@Acme.test');
  });

  it('is checked before consent', async () => {
    expectDeny(await gate({ purpose: 'marketing', lead: lead({ consent: NO_CONSENT }) }, true), 'suppressed');
  });
});

/* ------------------------------------------------------------------ *
 * 7. CONSENT — the rule this phase exists for
 * ------------------------------------------------------------------ */

describe('7. no_consent — transactional', () => {
  it.each([
    ['no consent record at all', undefined],
    ['an explicitly null record', null],
    ['NO_CONSENT', NO_CONSENT],
    ['marketing false', { marketing: false, basis: 'none', capturedAt: null, ip: '', source: '' }],
  ])('ALLOWS a transactional send with %s', async (_label, consent) => {
    expect(await gate({ purpose: 'transactional', lead: lead({ consent }) })).toEqual({ allowed: true });
  });
});

describe('7. no_consent — marketing', () => {
  it.each([
    ['no consent record at all', undefined],
    ['an explicitly null record', null],
    ['NO_CONSENT', NO_CONSENT],
  ])('DENIES a marketing send with %s', async (_label, consent) => {
    expectDeny(await gate({ purpose: 'marketing', lead: lead({ consent }) }), 'no_consent');
  });

  it('allows a marketing send with a complete ConsentRecord', async () => {
    expect(await gate({ purpose: 'marketing', lead: lead({ consent: VALID_MARKETING_CONSENT }) })).toEqual({
      allowed: true,
    });
  });

  it.each(CONSENT_BASES.filter((basis) => basis !== 'none'))(
    'allows a marketing send on the %s basis',
    async (basis) => {
      expect(
        await gate({
          purpose: 'marketing',
          lead: lead({ consent: { ...VALID_MARKETING_CONSENT, basis } }),
        }),
      ).toEqual({ allowed: true });
    },
  );

  it('denies when marketing is true but no basis was recorded', async () => {
    expectDeny(
      await gate({
        purpose: 'marketing',
        lead: lead({ consent: { ...VALID_MARKETING_CONSENT, basis: 'none' } }),
      }),
      'no_consent',
    );
  });

  it('denies when marketing is true but capturedAt is missing', async () => {
    expectDeny(
      await gate({
        purpose: 'marketing',
        lead: lead({ consent: { ...VALID_MARKETING_CONSENT, capturedAt: null } }),
      }),
      'no_consent',
    );
  });

  it('denies when a basis and a date exist but the flag was never set', async () => {
    expectDeny(
      await gate({
        purpose: 'marketing',
        lead: lead({ consent: { ...VALID_MARKETING_CONSENT, marketing: false } }),
      }),
      'no_consent',
    );
  });

  it('denies an EMPTY-STRING basis — an absent basis is not consent', async () => {
    // `consentAllows` rejects the literal 'none' and nothing else, and the lead
    // schema defaulted `basis` to '' until mid-phase, so rows written then still
    // carry it. A naive pass-through would let this through. If this test ever
    // fails, every lead captured by the toolkit form becomes marketable.
    expectDeny(
      await gate({
        purpose: 'marketing',
        lead: lead({ consent: { marketing: true, basis: '', capturedAt: new Date(), ip: '', source: '' } }),
      }),
      'no_consent',
    );
  });

  it('denies an unrecognised basis string', async () => {
    expectDeny(
      await gate({
        purpose: 'marketing',
        lead: lead({ consent: { marketing: true, basis: 'because_we_felt_like_it', capturedAt: new Date() } }),
      }),
      'no_consent',
    );
  });

  it('is checked before the enrollment and already-sent flags', async () => {
    expectDeny(
      await gate({ purpose: 'marketing', enrollmentActive: false, alreadySent: true }),
      'no_consent',
    );
  });
});

/* ------------------------------------------------------------------ *
 * 8. enrollment_inactive
 * ------------------------------------------------------------------ */

describe('8. enrollment_inactive', () => {
  it('denies when the enrollment is not active', async () => {
    expectDeny(await gate({ enrollmentActive: false }), 'enrollment_inactive');
  });

  it('allows when the enrollment is active', async () => {
    expect(await gate({ enrollmentActive: true })).toEqual({ allowed: true });
  });

  it('allows when no enrollment is involved at all', async () => {
    expect(await gate({ enrollmentActive: undefined })).toEqual({ allowed: true });
  });

  it('reports a disabled sequence distinctly from an ended enrollment', async () => {
    // One enrollment ending is a different fact from the whole sequence being
    // switched off, and an operator asking "why did this not send" needs to know
    // which. `sequence_disabled` was added to DENY_REASONS for this.
    expectDeny(await gate({ sequenceEnabled: false }), 'sequence_disabled');
  });

  it('is checked before already_sent', async () => {
    expectDeny(await gate({ enrollmentActive: false, alreadySent: true }), 'enrollment_inactive');
  });
});

/* ------------------------------------------------------------------ *
 * 9. already_sent
 * ------------------------------------------------------------------ */

describe('9. already_sent', () => {
  it('denies a step that has already gone out', async () => {
    expectDeny(await gate({ alreadySent: true }), 'already_sent');
  });

  it('allows when it has not', async () => {
    expect(await gate({ alreadySent: false })).toEqual({ allowed: true });
  });

  it('is the last check, so it only fires when everything else passed', async () => {
    expect(await gate({ alreadySent: undefined })).toEqual({ allowed: true });
  });
});

/* ------------------------------------------------------------------ *
 * Ordering, end to end
 * ------------------------------------------------------------------ */

describe('check order', () => {
  it('reports the earliest failing check when several apply at once', async () => {
    const worst: EligibilityLead = {
      id: LEAD_ID,
      email: '',
      emailStatus: 'bounced',
      consent: NO_CONSENT,
    };

    // Peel the conditions off one at a time and watch the reason walk down the list.
    const sequence: [Partial<EligibilityLead>, DenyReason][] = [
      [{}, 'no_address'],
      [{ email: 'x@placeholder.local' }, 'placeholder_address'],
      [{ email: 'nonsense' }, 'invalid_address'],
      [{ email: 'ada@acme.test' }, 'bounced'],
      [{ email: 'ada@acme.test', emailStatus: 'active' }, 'suppressed'],
    ];

    for (const [patch, reason] of sequence) {
      expectDeny(
        await checkEligibility(
          { lead: { ...worst, ...patch }, purpose: 'marketing', enrollmentActive: false, alreadySent: true },
          deps(true),
        ),
        reason,
      );
    }
  });

  it('every reason it can return is a member of the contract enum', async () => {
    const produced: DenyReason[] = [
      'lead_missing',
      'no_address',
      'placeholder_address',
      'invalid_address',
      'unsubscribed',
      'bounced',
      'complained',
      'suppressed',
      'no_consent',
      'enrollment_inactive',
      'already_sent',
    ];
    for (const reason of produced) {
      expect(DENY_REASONS).toContain(reason);
    }
    // Documented as not implemented in this phase.
    expect(DENY_REASONS).toContain('frequency_cap');
  });
});

/* ------------------------------------------------------------------ *
 * The consent adapter
 * ------------------------------------------------------------------ */

describe('toConsentRecord', () => {
  it('returns undefined for a missing record, so consentAllows sees no consent', () => {
    expect(toConsentRecord(undefined)).toBeUndefined();
    expect(toConsentRecord(null)).toBeUndefined();
  });

  it('maps an empty basis to none', () => {
    expect(toConsentRecord({ marketing: true, basis: '' })?.basis).toBe('none');
  });

  it('maps an unknown basis to none', () => {
    expect(toConsentRecord({ basis: 'vibes' })?.basis).toBe('none');
  });

  it('keeps a recognised basis', () => {
    expect(toConsentRecord({ basis: 'double_opt_in' })?.basis).toBe('double_opt_in');
  });

  it('coerces a stored date string into a Date', () => {
    const record = toConsentRecord({ capturedAt: '2026-01-15T10:00:00.000Z' });
    expect(record?.capturedAt).toBeInstanceOf(Date);
    expect(record?.capturedAt?.toISOString()).toBe('2026-01-15T10:00:00.000Z');
  });

  it('turns an unparseable date into null rather than an Invalid Date', () => {
    expect(toConsentRecord({ capturedAt: 'not a date' as unknown as string })?.capturedAt).toBeNull();
  });

  it('treats a truthy non-boolean marketing value as not consented', () => {
    const loose = { marketing: 'yes' } as unknown as ConsentLike;
    expect(toConsentRecord(loose)?.marketing).toBe(false);
  });

  it('fills the fields the lead schema does not store', () => {
    expect(toConsentRecord({ marketing: false })).toEqual({
      marketing: false,
      basis: 'none',
      capturedAt: null,
      ip: '',
      source: '',
    });
  });
});
