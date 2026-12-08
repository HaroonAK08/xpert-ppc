import { describe, expect, it } from 'vitest';
import type { AutomationCondition } from '../../src/contracts';
import { evaluateAll, evaluateCondition, resolveField } from '../../src/modules/automation/conditions';

/**
 * The matcher is the part of the automation engine an operator reasons about
 * when they ask "why did this rule fire on that lead". It is pure, so it is
 * tested exhaustively here and nowhere else has to re-test an operator.
 *
 * The snapshot mirrors a real `LeadRecord`, including the empty strings the
 * repository fills unset fields with — those are the values that make or break
 * `exists`.
 */
const lead: Record<string, unknown> = {
  id: '6650000000000000000000aa',
  name: 'Ada Lovelace',
  email: 'Ada@Example.com',
  status: 'new',
  qualification: 'unreviewed',
  source: 'Toolkit',
  sourceDetail: 'google-ads',
  sourcePath: '/google-ads',
  ownerId: null,
  emailStatus: 'active',
  company: '',
  website: 'https://example.com/pricing',
  phone: '',
  tags: ['VIP', 'newsletter'],
  consent: { marketing: true, capturedAt: new Date('2024-01-01T00:00:00.000Z'), ip: '1.2.3.4', basis: 'form' },
  utm: { source: 'google', medium: 'cpc', campaign: 'brand', term: '', content: '' },
  customFields: { service: 'Google Ads', budget: 5000, trial: false, scoreText: '42' },
  createdAt: new Date('2024-06-01T12:00:00.000Z'),
};

const when = (field: string, op: AutomationCondition['op'], value?: unknown): AutomationCondition =>
  value === undefined ? { field, op } : { field, op, value };

describe('resolveField', () => {
  it('reads a top-level field', () => {
    expect(resolveField(lead, 'status')).toBe('new');
  });

  it('reads a dotted path into a subdocument', () => {
    expect(resolveField(lead, 'consent.marketing')).toBe(true);
    expect(resolveField(lead, 'utm.source')).toBe('google');
  });

  it('reads a tenant-defined custom field', () => {
    expect(resolveField(lead, 'customFields.service')).toBe('Google Ads');
    expect(resolveField(lead, 'customFields.budget')).toBe(5000);
  });

  it('returns undefined for an unknown field instead of throwing', () => {
    expect(resolveField(lead, 'nope')).toBeUndefined();
    expect(resolveField(lead, 'customFields.missing')).toBeUndefined();
  });

  it('returns undefined when a path walks through a non-object', () => {
    expect(resolveField(lead, 'status.length')).toBeUndefined();
    expect(resolveField(lead, 'ownerId.anything')).toBeUndefined();
    expect(resolveField(lead, 'createdAt.getTime')).toBeUndefined();
  });

  it('refuses prototype paths', () => {
    expect(resolveField(lead, '__proto__')).toBeUndefined();
    expect(resolveField(lead, 'constructor.name')).toBeUndefined();
  });

  it('handles an empty or malformed field name', () => {
    expect(resolveField(lead, '')).toBeUndefined();
    expect(resolveField(lead, 'utm..source')).toBeUndefined();
  });

  it('indexes into an array only with a real index', () => {
    expect(resolveField(lead, 'tags.0')).toBe('VIP');
    expect(resolveField(lead, 'tags.length')).toBeUndefined();
  });
});

describe('evaluateCondition — eq / neq', () => {
  it('matches an exact string', () => {
    expect(evaluateCondition(lead, when('status', 'eq', 'new'))).toBe(true);
  });

  it('is case-insensitive for strings', () => {
    expect(evaluateCondition(lead, when('source', 'eq', 'toolkit'))).toBe(true);
    expect(evaluateCondition(lead, when('source', 'eq', 'TOOLKIT'))).toBe(true);
    expect(evaluateCondition(lead, when('email', 'eq', 'ada@example.com'))).toBe(true);
  });

  it('ignores surrounding whitespace', () => {
    expect(evaluateCondition(lead, when('status', 'eq', '  new '))).toBe(true);
  });

  it('does not match a different value', () => {
    expect(evaluateCondition(lead, when('status', 'eq', 'contacted'))).toBe(false);
  });

  it('matches booleans and nulls', () => {
    expect(evaluateCondition(lead, when('consent.marketing', 'eq', true))).toBe(true);
    expect(evaluateCondition(lead, when('consent.marketing', 'eq', false))).toBe(false);
    expect(evaluateCondition(lead, when('ownerId', 'eq', null))).toBe(true);
  });

  it('matches a number without coercing a string to it', () => {
    expect(evaluateCondition(lead, when('customFields.budget', 'eq', 5000))).toBe(true);
    expect(evaluateCondition(lead, when('customFields.budget', 'eq', '5000'))).toBe(false);
  });

  it('matches a date against its ISO string', () => {
    expect(evaluateCondition(lead, when('consent.capturedAt', 'eq', '2024-01-01T00:00:00.000Z'))).toBe(true);
    expect(evaluateCondition(lead, when('consent.capturedAt', 'eq', '2024-02-01T00:00:00.000Z'))).toBe(false);
  });

  it('neq is the negation, including for a missing field', () => {
    expect(evaluateCondition(lead, when('status', 'neq', 'contacted'))).toBe(true);
    expect(evaluateCondition(lead, when('status', 'neq', 'new'))).toBe(false);
    expect(evaluateCondition(lead, when('nope', 'neq', 'anything'))).toBe(true);
  });
});

describe('evaluateCondition — in / not_in', () => {
  it('matches when the value is in the list, case-insensitively', () => {
    expect(evaluateCondition(lead, when('status', 'in', ['NEW', 'contacted']))).toBe(true);
  });

  it('does not match when the value is absent from the list', () => {
    expect(evaluateCondition(lead, when('status', 'in', ['converted', 'closed']))).toBe(false);
  });

  it('matches an array field when any member is listed', () => {
    expect(evaluateCondition(lead, when('tags', 'in', ['vip', 'churned']))).toBe(true);
    expect(evaluateCondition(lead, when('tags', 'in', ['churned']))).toBe(false);
  });

  it('refuses a non-array value rather than guessing', () => {
    expect(evaluateCondition(lead, when('status', 'in', 'new'))).toBe(false);
    expect(evaluateCondition(lead, when('status', 'not_in', 'new'))).toBe(false);
  });

  it('not_in excludes listed values and passes a missing field', () => {
    expect(evaluateCondition(lead, when('status', 'not_in', ['converted']))).toBe(true);
    expect(evaluateCondition(lead, when('status', 'not_in', ['new']))).toBe(false);
    expect(evaluateCondition(lead, when('nope', 'not_in', ['new']))).toBe(true);
  });
});

describe('evaluateCondition — contains', () => {
  it('finds a substring, case-insensitively', () => {
    expect(evaluateCondition(lead, when('website', 'contains', 'PRICING'))).toBe(true);
    expect(evaluateCondition(lead, when('sourceDetail', 'contains', 'google'))).toBe(true);
  });

  it('does not find a substring that is not there', () => {
    expect(evaluateCondition(lead, when('website', 'contains', 'checkout'))).toBe(false);
  });

  it('treats an array field as membership, not substring', () => {
    expect(evaluateCondition(lead, when('tags', 'contains', 'vip'))).toBe(true);
    expect(evaluateCondition(lead, when('tags', 'contains', 'vi'))).toBe(false);
  });

  it('refuses an empty needle, which would otherwise match every lead', () => {
    expect(evaluateCondition(lead, when('website', 'contains', ''))).toBe(false);
    expect(evaluateCondition(lead, when('website', 'contains', '   '))).toBe(false);
  });

  it('returns false for a missing field or a non-text value', () => {
    expect(evaluateCondition(lead, when('nope', 'contains', 'x'))).toBe(false);
    expect(evaluateCondition(lead, when('customFields.budget', 'contains', '50'))).toBe(false);
  });
});

describe('evaluateCondition — exists / not_exists', () => {
  it('a populated field exists', () => {
    expect(evaluateCondition(lead, when('website', 'exists'))).toBe(true);
    expect(evaluateCondition(lead, when('tags', 'exists'))).toBe(true);
    expect(evaluateCondition(lead, when('consent.capturedAt', 'exists'))).toBe(true);
  });

  it('false and 0 exist — they are values, not absences', () => {
    expect(evaluateCondition(lead, when('customFields.trial', 'exists'))).toBe(true);
  });

  it('an empty string does not exist, because the repository writes "" for unset', () => {
    expect(evaluateCondition(lead, when('company', 'exists'))).toBe(false);
    expect(evaluateCondition(lead, when('company', 'not_exists'))).toBe(true);
    expect(evaluateCondition(lead, when('utm.term', 'not_exists'))).toBe(true);
  });

  it('null and missing fields do not exist', () => {
    expect(evaluateCondition(lead, when('ownerId', 'exists'))).toBe(false);
    expect(evaluateCondition(lead, when('ownerId', 'not_exists'))).toBe(true);
    expect(evaluateCondition(lead, when('customFields.missing', 'exists'))).toBe(false);
  });

  it('an empty array does not exist', () => {
    expect(evaluateCondition({ tags: [] }, when('tags', 'exists'))).toBe(false);
  });
});

describe('evaluateCondition — gt / lt', () => {
  it('compares numbers', () => {
    expect(evaluateCondition(lead, when('customFields.budget', 'gt', 1000))).toBe(true);
    expect(evaluateCondition(lead, when('customFields.budget', 'lt', 1000))).toBe(false);
    expect(evaluateCondition(lead, when('customFields.budget', 'lt', 9000))).toBe(true);
  });

  it('compares a numeric string to a number', () => {
    expect(evaluateCondition(lead, when('customFields.scoreText', 'gt', 40))).toBe(true);
    expect(evaluateCondition(lead, when('customFields.scoreText', 'lt', 40))).toBe(false);
  });

  it('compares dates, including against an ISO string', () => {
    expect(evaluateCondition(lead, when('createdAt', 'gt', '2024-01-01T00:00:00.000Z'))).toBe(true);
    expect(evaluateCondition(lead, when('createdAt', 'lt', '2024-01-01T00:00:00.000Z'))).toBe(false);
    expect(evaluateCondition(lead, when('consent.capturedAt', 'lt', new Date('2025-01-01')))).toBe(true);
  });

  it('is false, not an error, when the two sides are not comparable', () => {
    expect(evaluateCondition(lead, when('status', 'gt', 5))).toBe(false);
    expect(evaluateCondition(lead, when('nope', 'gt', 5))).toBe(false);
    expect(evaluateCondition(lead, when('customFields.budget', 'gt', 'many'))).toBe(false);
    expect(evaluateCondition(lead, when('tags', 'gt', 1))).toBe(false);
  });

  it('does not coerce booleans onto a number scale', () => {
    expect(evaluateCondition(lead, when('consent.marketing', 'gt', 0))).toBe(false);
  });

  it('does not treat an empty string as zero', () => {
    expect(evaluateCondition(lead, when('company', 'lt', 1))).toBe(false);
  });

  it('is strict, not inclusive', () => {
    expect(evaluateCondition(lead, when('customFields.budget', 'gt', 5000))).toBe(false);
    expect(evaluateCondition(lead, when('customFields.budget', 'lt', 5000))).toBe(false);
  });
});

describe('evaluateCondition — malformed input', () => {
  it('an unknown operator matches nothing', () => {
    const rogue = { field: 'status', op: 'regex', value: '.*' } as unknown as AutomationCondition;
    expect(evaluateCondition(lead, rogue)).toBe(false);
  });

  it('does not throw on a condition with no field', () => {
    const rogue = { field: '', op: 'eq', value: 'x' } as AutomationCondition;
    expect(() => evaluateCondition(lead, rogue)).not.toThrow();
    expect(evaluateCondition(lead, rogue)).toBe(false);
  });

  it('does not throw on an empty lead snapshot', () => {
    expect(evaluateCondition({}, when('consent.marketing', 'eq', true))).toBe(false);
  });
});

describe('evaluateAll', () => {
  it('an empty condition list matches everything', () => {
    expect(evaluateAll(lead, [])).toBe(true);
  });

  it('ANDs every condition', () => {
    expect(
      evaluateAll(lead, [
        when('source', 'eq', 'toolkit'),
        when('consent.marketing', 'eq', true),
        when('tags', 'contains', 'vip'),
      ]),
    ).toBe(true);
  });

  it('one false condition fails the whole set', () => {
    expect(
      evaluateAll(lead, [when('source', 'eq', 'toolkit'), when('status', 'eq', 'converted')]),
    ).toBe(false);
  });

  it('a condition on a field the lead does not have fails the set', () => {
    expect(evaluateAll(lead, [when('source', 'eq', 'toolkit'), when('customFields.plan', 'exists')])).toBe(
      false,
    );
  });
});
