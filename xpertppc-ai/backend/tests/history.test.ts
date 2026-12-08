import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_NAME_FALLBACK,
  CAPABILITY_REQUIREMENTS,
  DEFAULT_FRESHNESS_POLICY,
  DEFAULT_RESTATEMENT_WINDOW_DAYS,
  HISTORY_CAPABILITIES,
  LABELLED_TRAINING_EXAMPLES,
  advanceCursor,
  alignPeriods,
  analyzeTrend,
  assessFreshness,
  buildSeries,
  capabilityReadiness,
  capabilityRequirement,
  clusterCampaigns,
  comparePeriods,
  dedupeObservations,
  describeIdentityStrategies,
  detectChangePoints,
  detectStatisticalAnomalies,
  forecastMetric,
  implementedCapabilities,
  makeObservation,
  metricPoints,
  newSyncCursor,
  normalizeEntityName,
  observationId,
  observationsFromDataset,
  periodOverPeriod,
  planIncrementalSync,
  predictPerformance,
  resolveAccountIdentity,
  resolveCampaignIdentity,
  seriesCoverage,
  usableObservations,
  type AccountIdentity,
  type DatePeriod,
  type EntityRef,
  type HistoryCapability,
  type HistoryMetric,
  type Observation,
  type ObservationSeries,
} from '../src/history';
import type { CanonicalAccount, CanonicalCampaign } from '../src/contracts/canonical';
import type { MetricTotals } from '../src/engines/metrics';
import { resolveConfiguration } from '../src/config';
import { csvAdapter } from '../src/sources';

/**
 * Historical structures.
 *
 * Every fixture below is HAND-BUILT and obviously synthetic. None of it is
 * sampled, inferred or presented as a real account. It exists to assert
 * arithmetic and refusals — the two things this module actually does — and
 * the whole point of the module is that the product has no real history to
 * draw on.
 *
 * These tests describe the failure modes `src/history/identity.ts` writes
 * down, and exist so those sentences cannot quietly stop being true.
 */

/* ───────────── fixtures ───────────── */

const NOTHING: MetricTotals = {
  impressions: null,
  clicks: null,
  cost: null,
  conversions: null,
  conversionValue: null,
};

function totals(partial: Partial<MetricTotals>): MetricTotals {
  return { ...NOTHING, ...partial };
}

function account(overrides: Partial<CanonicalAccount> = {}): CanonicalAccount {
  return {
    id: null,
    name: null,
    platform: 'google_ads',
    market: 'global_us',
    currency: null,
    currencySource: null,
    industry: null,
    subcategory: null,
    businessModel: null,
    reportingPeriod: { label: null, start: null, end: null, source: 'unknown' },
    observed: NOTHING,
    derived: { ctr: null, cpc: null, cpm: null, conversionRate: null, cpa: null, roas: null },
    ...overrides,
  };
}

function campaign(name: string, overrides: Partial<CanonicalCampaign> = {}): CanonicalCampaign {
  return {
    id: null,
    name,
    platform: 'google_ads',
    campaignType: null,
    objective: null,
    status: null,
    observed: NOTHING,
    derived: { ctr: null, cpc: null, cpm: null, conversionRate: null, cpa: null, roas: null },
    dateRange: null,
    sourceRows: 1,
    ...overrides,
  };
}

function identityOf(input: Parameters<typeof resolveAccountIdentity>[0]): AccountIdentity {
  const resolved = resolveAccountIdentity(input);
  if (!resolved.ok) throw new Error(resolved.message);
  return resolved.identity;
}

function ref(key: string, label = key, level: 'account' | 'campaign' = 'account'): EntityRef {
  return { level, key, accountKey: key, label, identityStrategy: 'test_fixture' };
}

function period(start: string, end: string): DatePeriod {
  return { start, end };
}

let fingerprintCounter = 0;

function observe(
  entity: EntityRef,
  dates: DatePeriod,
  observed: MetricTotals,
  options: { recordedAt?: string; fingerprint?: string } = {},
): Observation {
  fingerprintCounter += 1;
  const result = makeObservation({
    entity,
    period: dates,
    source: {
      kind: 'csv_upload',
      adapter: 'csv@1',
      fingerprint: options.fingerprint ?? `fp-${fingerprintCounter}`,
    },
    observed,
    recordedAt: options.recordedAt ?? '2026-11-01T00:00:00.000Z',
  });
  if (!result.ok) throw new Error(result.message);
  return result.observation;
}

function seriesOf(observations: Observation[]): ObservationSeries {
  const built = buildSeries(observations);
  if (!built.ok) throw new Error(built.message);
  return built.series;
}

/* ───────────── identity ───────────── */

describe('account identity is stable across reports', () => {
  it('a declared key survives a changed account name', () => {
    // The two uploads are the same client. Their filenames are not the same.
    const october = identityOf({ account: account({ name: 'october-export.csv' }), declaredKey: 'acme-ltd' });
    const november = identityOf({ account: account({ name: 'november (3).csv' }), declaredKey: 'acme-ltd' });
    expect(november.key).toBe(october.key);
    expect(october.strength).toBe('stable');
  });

  it('is scoped to the platform, because a Google CTR and a Meta CTR are not one quantity', () => {
    const google = identityOf({ account: account({ platform: 'google_ads' }), declaredKey: 'acme-ltd' });
    const meta = identityOf({ account: account({ platform: 'meta_ads' }), declaredKey: 'acme-ltd' });
    expect(meta.key).not.toBe(google.key);
  });

  it('prefers the operator-declared key over a platform id when both exist', () => {
    const resolved = resolveAccountIdentity({ account: account({ id: '123-456-7890' }), declaredKey: 'acme-ltd' });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.strategy).toBe('account_declared_key');
    expect(resolved.skipped).toEqual([]);
  });

  it('falls through to the platform account id when nothing was declared', () => {
    const resolved = resolveAccountIdentity({ account: account({ id: '123-456-7890' }) });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.strategy).toBe('account_platform_id');
    expect(resolved.skipped).toEqual(['account_declared_key']);
  });

  it('REFUSES rather than inventing a key when a CSV carries neither', () => {
    // This is the real state of the only implemented source. A generated key
    // would make every upload a new entity and the history meaningless.
    const resolved = resolveAccountIdentity({ account: account({ name: 'report.csv' }) });
    expect(resolved.ok).toBe(false);
    if (resolved.ok) return;
    expect(resolved.code).toBe('unresolvable');
    expect(resolved.tried).toEqual(['account_declared_key', 'account_platform_id']);
  });
});

describe('the documented identity failure modes behave as documented', () => {
  it('FAILURE MODE: the name fallback merges two advertisers who both uploaded "report.csv"', () => {
    const clientA = resolveAccountIdentity({ account: account({ name: 'report.csv' }) }, [ACCOUNT_NAME_FALLBACK]);
    const clientB = resolveAccountIdentity({ account: account({ name: 'Report.CSV' }) }, [ACCOUNT_NAME_FALLBACK]);
    expect(clientA.ok && clientB.ok).toBe(true);
    if (!clientA.ok || !clientB.ok) return;
    // Identical keys for unrelated advertisers. Exactly why it is not default.
    expect(clientB.identity.key).toBe(clientA.identity.key);
    expect(clientA.identity.strength).toBe('fragile');
    expect(ACCOUNT_NAME_FALLBACK.failureModes.join(' ')).toContain('report.csv');
  });

  it('the name fallback is not in the default chain', () => {
    const described = describeIdentityStrategies().find((entry) => entry.id === 'account_name_fallback');
    expect(described?.inDefaultChain).toBe(false);
  });

  it('FAILURE MODE: a renamed campaign looks like a new campaign', () => {
    const scope = identityOf({ account: account(), declaredKey: 'acme-ltd' });
    const before = resolveCampaignIdentity({ campaign: campaign('Brand - Exact'), account: scope });
    const after = resolveCampaignIdentity({ campaign: campaign('Brand Exact (2026)'), account: scope });
    expect(before.ok && after.ok).toBe(true);
    if (!before.ok || !after.ok) return;
    expect(after.identity.key).not.toBe(before.identity.key);
    expect(before.identity.strength).toBe('fragile');
    expect(before.identity.basis).toContain('rename');
  });

  it('a platform campaign id survives the same rename', () => {
    const scope = identityOf({ account: account(), declaredKey: 'acme-ltd' });
    const before = resolveCampaignIdentity({ campaign: campaign('Brand - Exact', { id: 'c-1' }), account: scope });
    const after = resolveCampaignIdentity({ campaign: campaign('Brand Exact (2026)', { id: 'c-1' }), account: scope });
    expect(before.ok && after.ok).toBe(true);
    if (!before.ok || !after.ok) return;
    expect(after.identity.key).toBe(before.identity.key);
    expect(after.identity.strength).toBe('stable');
  });

  it('FAILURE MODE: two accounts both running "Brand" do NOT collide, because the key carries its account scope', () => {
    const acme = identityOf({ account: account(), declaredKey: 'acme-ltd' });
    const other = identityOf({ account: account(), declaredKey: 'beta-co' });
    const brandA = resolveCampaignIdentity({ campaign: campaign('Brand'), account: acme });
    const brandB = resolveCampaignIdentity({ campaign: campaign('Brand'), account: other });
    expect(brandA.ok && brandB.ok).toBe(true);
    if (!brandA.ok || !brandB.ok) return;
    expect(brandB.identity.key).not.toBe(brandA.identity.key);
    expect(brandA.identity.accountKey).toBe(acme.key);
  });

  it('FAILURE MODE: the collision moves up a level — ambiguous accounts make their campaigns collide', () => {
    const resolve = (name: string) => {
      const scope = resolveAccountIdentity({ account: account({ name }) }, [ACCOUNT_NAME_FALLBACK]);
      if (!scope.ok) throw new Error(scope.message);
      const result = resolveCampaignIdentity({ campaign: campaign('Brand'), account: scope.identity });
      if (!result.ok) throw new Error(result.message);
      return result.identity.key;
    };
    // Two different advertisers, two files called report.csv, one campaign key.
    expect(resolve('report.csv')).toBe(resolve('report.csv'));
  });

  it('FAILURE MODE: two campaigns named "Brand" inside ONE account are one key', () => {
    const scope = identityOf({ account: account(), declaredKey: 'acme-ltd' });
    const first = resolveCampaignIdentity({ campaign: campaign('Brand'), account: scope });
    const second = resolveCampaignIdentity({ campaign: campaign('brand'), account: scope });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.identity.key).toBe(first.identity.key);
    expect(
      describeIdentityStrategies()
        .find((entry) => entry.id === 'campaign_normalized_name')
        ?.failureModes.join(' '),
    ).toContain('collide');
  });

  it('case and whitespace are deliberately merged, and nothing beyond them is', () => {
    expect(normalizeEntityName('  Brand   Exact ')).toBe('brand exact');
    expect(normalizeEntityName('Brand Exact')).toBe(normalizeEntityName('brand  exact'));
    // No fuzzy matching: a copy is a different campaign.
    expect(normalizeEntityName('Brand Exact - copy')).not.toBe(normalizeEntityName('Brand Exact'));
  });

  it('a campaign with no usable name is refused, not given a placeholder key', () => {
    const scope = identityOf({ account: account(), declaredKey: 'acme-ltd' });
    const resolved = resolveCampaignIdentity({ campaign: campaign('   '), account: scope });
    expect(resolved.ok).toBe(false);
  });

  it('a name cannot forge a key boundary to collide with another entity', () => {
    const scope = identityOf({ account: account(), declaredKey: 'acme-ltd' });
    const sneaky = resolveCampaignIdentity({ campaign: campaign('x:campaign_normalized_name:brand'), account: scope });
    const plain = resolveCampaignIdentity({ campaign: campaign('brand'), account: scope });
    expect(sneaky.ok && plain.ok).toBe(true);
    if (!sneaky.ok || !plain.ok) return;
    expect(sneaky.identity.key).not.toBe(plain.identity.key);
  });

  it('every strategy publishes its failure modes', () => {
    const described = describeIdentityStrategies();
    expect(described.length).toBeGreaterThan(0);
    for (const entry of described) {
      expect(entry.failureModes.length).toBeGreaterThan(0);
    }
  });
});

/* ───────────── date alignment ───────────── */

describe('misaligned periods are refused, not coerced', () => {
  it('refuses a 30-day window against a 28-day one', () => {
    const result = alignPeriods([period('2026-02-01', '2026-02-28'), period('2026-03-02', '2026-03-31')]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failures.map((failure) => failure.code)).toContain('unequal_length');
    // The refusal says so rather than scaling one to the other.
    expect(result.failures[0]?.message).toContain('refused');
  });

  it('refuses two overlapping rolling-30-day exports', () => {
    const result = comparePeriods(period('2026-09-01', '2026-09-30'), period('2026-09-15', '2026-10-14'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failures.map((failure) => failure.code)).toContain('overlapping_periods');
    expect(result.failures[0]?.message).toContain('double-count');
  });

  it('calls an exact repeat a duplicate rather than an overlap', () => {
    const result = alignPeriods([period('2026-09-01', '2026-09-30'), period('2026-09-01', '2026-09-30')]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failures.map((failure) => failure.code)).toEqual(['duplicate_period']);
  });

  it('accepts whole calendar months of different lengths, and says which rule it used', () => {
    const result = alignPeriods([
      period('2026-02-01', '2026-02-28'),
      period('2026-03-01', '2026-03-31'),
      period('2026-01-01', '2026-01-31'),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment).toBe('calendar_month');
    // Null, because the lengths legitimately differ and a single number would lie.
    expect(result.lengthDays).toBeNull();
    expect(result.periods.map((entry) => entry.start)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01']);
  });

  it('accepts equal-length windows and reports the length', () => {
    const result = alignPeriods([period('2026-09-01', '2026-09-07'), period('2026-09-08', '2026-09-14')]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment).toBe('equal_length');
    expect(result.lengthDays).toBe(7);
  });

  it('rejects a date that does not exist instead of rolling it into the next month', () => {
    const result = alignPeriods([period('2026-02-01', '2026-02-30')]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failures[0]?.code).toBe('invalid_period');
  });

  it('rejects a reversed range instead of swapping the ends', () => {
    const result = alignPeriods([period('2026-09-30', '2026-09-01')]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failures[0]?.code).toBe('invalid_period');
  });

  it('reports a gap without failing on it — a hole is not an incomparability', () => {
    const result = alignPeriods([period('2026-01-01', '2026-01-31'), period('2026-03-01', '2026-03-31')]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.gaps).toHaveLength(1);
    expect(result.gaps[0]?.missingDays).toBe(28);
  });

  it('refuses an empty set rather than returning a vacuously aligned one', () => {
    const result = alignPeriods([]);
    expect(result.ok).toBe(false);
  });
});

/* ───────────── deduplication ───────────── */

describe('duplicate ingestion does not double-count', () => {
  const entity = ref('acct:test:acme');
  const october = period('2026-10-01', '2026-10-31');

  it('identity is (entity, period, source kind) and NOT the file fingerprint', () => {
    // Two exports of one October. Google stamps the export time into the
    // preamble, so the bytes differ every time.
    const first = observe(entity, october, totals({ cost: 1000, clicks: 500 }), { fingerprint: 'bytes-a' });
    const second = observe(entity, october, totals({ cost: 1000, clicks: 500 }), { fingerprint: 'bytes-b' });
    expect(second.id).toBe(first.id);
    expect(second.source.fingerprint).not.toBe(first.source.fingerprint);
  });

  it('collapses the repeat to one point and does not sum the cost', () => {
    const first = observe(entity, october, totals({ cost: 1000, clicks: 500 }), { fingerprint: 'bytes-a' });
    const second = observe(entity, october, totals({ cost: 1000, clicks: 500 }), { fingerprint: 'bytes-b' });
    const outcome = dedupeObservations([first, second]);
    expect(outcome.accepted).toBe(1);
    expect(outcome.duplicatesIgnored).toBe(1);
    expect(outcome.observations[0]?.observed.cost).toBe(1000);
    expect(outcome.restatements).toEqual([]);
  });

  it('every input is either accepted or counted as a duplicate — none vanishes', () => {
    const inputs = [
      observe(entity, october, totals({ cost: 1000 }), { fingerprint: 'a' }),
      observe(entity, october, totals({ cost: 1000 }), { fingerprint: 'b' }),
      observe(entity, period('2026-09-01', '2026-09-30'), totals({ cost: 900 })),
    ];
    const outcome = dedupeObservations(inputs);
    expect(outcome.accepted + outcome.duplicatesIgnored).toBe(inputs.length);
  });

  it('records a restatement when the second pull of one period carries different numbers', () => {
    // Conversions backfill. The October figure genuinely changed.
    const first = observe(entity, october, totals({ cost: 1000, conversions: 20 }), {
      recordedAt: '2026-11-01T00:00:00.000Z',
      fingerprint: 'bytes-a',
    });
    const second = observe(entity, october, totals({ cost: 1000, conversions: 25 }), {
      recordedAt: '2026-12-01T00:00:00.000Z',
      fingerprint: 'bytes-b',
    });
    const outcome = dedupeObservations([first, second]);
    expect(outcome.accepted).toBe(1);
    expect(outcome.observations[0]?.observed.conversions).toBe(25);
    expect(outcome.restatements).toHaveLength(1);
    expect(outcome.restatements[0]?.changed).toEqual([{ field: 'conversions', from: 20, to: 25 }]);
    expect(outcome.restatements[0]?.supersededFingerprint).toBe('bytes-a');
  });

  it('the newest reading wins regardless of ingest order, and the result is identical either way', () => {
    const older = observe(entity, october, totals({ conversions: 20 }), { recordedAt: '2026-11-01T00:00:00.000Z' });
    const newer = observe(entity, october, totals({ conversions: 25 }), { recordedAt: '2026-12-01T00:00:00.000Z' });
    const forwards = dedupeObservations([older, newer]);
    const backwards = dedupeObservations([newer, older]);
    expect(forwards.observations[0]?.observed.conversions).toBe(25);
    expect(backwards.observations[0]?.observed.conversions).toBe(25);
  });

  it('a series built from the duplicate is a one-point series, so nothing downstream sees two', () => {
    const built = buildSeries([
      observe(entity, october, totals({ cost: 1000 }), { fingerprint: 'a' }),
      observe(entity, october, totals({ cost: 1000 }), { fingerprint: 'b' }),
    ]);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.series.observations).toHaveLength(1);
    expect(built.series.ingestion.duplicatesIgnored).toBe(1);
  });

  it('refuses a series whose observations describe different entities', () => {
    const built = buildSeries([
      observe(ref('acct:a'), october, totals({ cost: 1 })),
      observe(ref('acct:b'), period('2026-11-01', '2026-11-30'), totals({ cost: 2 })),
    ]);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.code).toBe('mixed_entities');
  });

  it('refuses one period supplied by two different sources rather than guessing which to keep', () => {
    const fromCsv = observe(entity, october, totals({ cost: 1000 }));
    const fromApi = makeObservation({
      entity,
      period: october,
      source: { kind: 'google_ads_api', adapter: 'api@1', fingerprint: 'x' },
      observed: totals({ cost: 1010 }),
      recordedAt: '2026-11-02T00:00:00.000Z',
    });
    expect(fromApi.ok).toBe(true);
    if (!fromApi.ok) return;
    expect(fromApi.observation.id).not.toBe(fromCsv.id);
    const built = buildSeries([fromCsv, fromApi.observation]);
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.failures?.[0]?.code).toBe('duplicate_period');
  });
});

/* ───────────── sparse series ───────────── */

describe('sparse series are handled without inventing points', () => {
  const entity = ref('acct:test:acme');

  it('a missing metric is dropped, never interpolated or zeroed', () => {
    const series = seriesOf([
      observe(entity, period('2026-09-01', '2026-09-30'), totals({ clicks: 500, conversions: 25 })),
      // The conversion column was absent from this export.
      observe(entity, period('2026-10-01', '2026-10-31'), totals({ clicks: 480 })),
      observe(entity, period('2026-11-01', '2026-11-30'), totals({ clicks: 460, conversions: 23 })),
    ]);
    const points = metricPoints(series, 'conversions');
    expect(points.points.map((point) => point.value)).toEqual([25, 23]);
    expect(points.missing).toBe(1);
    expect(points.points.some((point) => point.value === 0)).toBe(false);
  });

  it('counts usable points per metric, not observations per series', () => {
    const series = seriesOf([
      observe(entity, period('2026-09-01', '2026-09-30'), totals({ clicks: 500, conversions: 25 })),
      observe(entity, period('2026-10-01', '2026-10-31'), totals({ clicks: 480 })),
    ]);
    expect(series.observations).toHaveLength(2);
    expect(usableObservations(series, 'clicks')).toBe(2);
    expect(usableObservations(series, 'conversions')).toBe(1);
  });

  it('reports a hole in the record as a count of missing periods', () => {
    const series = seriesOf([
      observe(entity, period('2026-01-01', '2026-01-31'), totals({ cost: 100 })),
      observe(entity, period('2026-03-01', '2026-03-31'), totals({ cost: 120 })),
    ]);
    const coverage = seriesCoverage(series);
    expect(coverage.observed).toBe(2);
    expect(coverage.missingPeriods).toBe(1);
    expect(coverage.expected).toBe(3);
    expect(coverage.completeness).toBeCloseTo(2 / 3, 10);
  });

  it('refuses to guess how many periods a non-whole gap hides', () => {
    // Four-day windows with a five-day hole: the cadence changed, and
    // rounding it to "about one missing" would state a count nobody can check.
    const series = seriesOf([
      observe(entity, period('2026-01-01', '2026-01-04'), totals({ cost: 100 })),
      observe(entity, period('2026-01-10', '2026-01-13'), totals({ cost: 120 })),
    ]);
    const coverage = seriesCoverage(series);
    expect(coverage.missingPeriods).toBeNull();
    expect(coverage.completeness).toBeNull();
  });

  it('a complete series reports complete coverage without rounding anything up', () => {
    const series = seriesOf([
      observe(entity, period('2026-01-01', '2026-01-31'), totals({ cost: 100 })),
      observe(entity, period('2026-02-01', '2026-02-28'), totals({ cost: 120 })),
    ]);
    expect(seriesCoverage(series).completeness).toBe(1);
  });
});

/* ───────────── period-over-period arithmetic ───────────── */

describe('period-over-period change is arithmetically correct', () => {
  const entity = ref('acct:test:acme');

  /**
   * Hand-calculated, deliberately.
   *
   * September: 10,000 impressions, 500 clicks, 250 cost, 25 conversions, 1,000 value.
   *   CTR  = 500 / 10,000 x 100 = 5.00
   *   CPC  = 250 / 500          = 0.50
   *   CPA  = 250 / 25           = 10.00
   *   ROAS = 1,000 / 250        = 4.00
   * October: 12,000 impressions, 480 clicks, 300 cost, 20 conversions, 900 value.
   *   CTR  = 480 / 12,000 x 100 = 4.00
   *   CPC  = 300 / 480          = 0.625
   *   CPA  = 300 / 20           = 15.00
   *   ROAS = 900 / 300          = 3.00
   */
  const twoMonths = () =>
    seriesOf([
      observe(entity, period('2026-09-01', '2026-09-30'), {
        impressions: 10_000,
        clicks: 500,
        cost: 250,
        conversions: 25,
        conversionValue: 1000,
      }),
      observe(entity, period('2026-10-01', '2026-10-31'), {
        impressions: 12_000,
        clicks: 480,
        cost: 300,
        conversions: 20,
        conversionValue: 900,
      }),
    ]);

  it('CTR fell from 5.00 to 4.00: −1.00 absolute, −20% relative, and that is unfavourable', () => {
    const result = periodOverPeriod(twoMonths(), 'ctr');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.previous.value).toBeCloseTo(5, 10);
    expect(result.current.value).toBeCloseTo(4, 10);
    expect(result.absolute).toBeCloseTo(-1, 10);
    expect(result.relativePct).toBeCloseTo(-20, 10);
    expect(result.direction).toBe('decrease');
    expect(result.assessment).toBe('unfavourable');
    expect(result.previous.period).toEqual(period('2026-09-01', '2026-09-30'));
    expect(result.current.period).toEqual(period('2026-10-01', '2026-10-31'));
  });

  it('CPA rose from 10.00 to 15.00: +5.00 absolute, +50% relative, unfavourable because lower is better', () => {
    const result = periodOverPeriod(twoMonths(), 'cpa');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.absolute).toBeCloseTo(5, 10);
    expect(result.relativePct).toBeCloseTo(50, 10);
    expect(result.assessment).toBe('unfavourable');
  });

  it('CPC rose from 0.50 to 0.625: +0.125 absolute, +25% relative', () => {
    const result = periodOverPeriod(twoMonths(), 'cpc');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.absolute).toBeCloseTo(0.125, 10);
    expect(result.relativePct).toBeCloseTo(25, 10);
  });

  it('cost rose from 250 to 300: +50, +20%, and is NOT called good or bad', () => {
    const result = periodOverPeriod(twoMonths(), 'cost');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.absolute).toBe(50);
    expect(result.relativePct).toBeCloseTo(20, 10);
    // Spend rising is a decision, not a finding.
    expect(result.assessment).toBe('not_assessable');
  });

  it('flags that September has 30 days and October 31, so the totals comparison is not like for like', () => {
    const result = periodOverPeriod(twoMonths(), 'cost');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.unequalCalendarLength).toBe(true);
    expect(result.periodsSkipped).toBe(0);
    expect(result.gapDaysBetween).toBe(0);
  });

  it('equal-length windows are not flagged as unequal', () => {
    const series = seriesOf([
      observe(entity, period('2026-09-01', '2026-09-07'), totals({ cost: 100, clicks: 50 })),
      observe(entity, period('2026-09-08', '2026-09-14'), totals({ cost: 110, clicks: 50 })),
    ]);
    const result = periodOverPeriod(series, 'cost');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.unequalCalendarLength).toBe(false);
  });

  it('an unchanged metric is neutral, not favourable', () => {
    const series = seriesOf([
      observe(entity, period('2026-09-01', '2026-09-30'), totals({ impressions: 1000, clicks: 50 })),
      observe(entity, period('2026-10-01', '2026-10-31'), totals({ impressions: 2000, clicks: 100 })),
    ]);
    const result = periodOverPeriod(series, 'ctr');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.absolute).toBe(0);
    expect(result.direction).toBe('unchanged');
    expect(result.assessment).toBe('neutral');
  });

  it('a change from zero has no percentage, and says so with null rather than Infinity', () => {
    const series = seriesOf([
      observe(entity, period('2026-09-01', '2026-09-30'), totals({ conversions: 0, clicks: 100, cost: 50 })),
      observe(entity, period('2026-10-01', '2026-10-31'), totals({ conversions: 10, clicks: 100, cost: 50 })),
    ]);
    const result = periodOverPeriod(series, 'conversions');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.absolute).toBe(10);
    expect(result.relativePct).toBeNull();
  });

  it('says when the two compared periods are not adjacent, rather than calling a gap a period', () => {
    const series = seriesOf([
      observe(entity, period('2026-09-01', '2026-09-30'), totals({ clicks: 100, conversions: 10 })),
      observe(entity, period('2026-10-01', '2026-10-31'), totals({ clicks: 100 })),
      observe(entity, period('2026-11-01', '2026-11-30'), totals({ clicks: 100, conversions: 20 })),
    ]);
    const result = periodOverPeriod(series, 'conversions');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.periodsSkipped).toBe(1);
    expect(result.previous.period.start).toBe('2026-09-01');
    expect(result.current.period.start).toBe('2026-11-01');
  });

  it('counts the days of a missing period as a gap between the compared periods', () => {
    const series = seriesOf([
      observe(entity, period('2026-01-01', '2026-01-31'), totals({ cost: 100 })),
      observe(entity, period('2026-03-01', '2026-03-31'), totals({ cost: 120 })),
    ]);
    const result = periodOverPeriod(series, 'cost');
    expect(result.status).toBe('computed');
    if (result.status !== 'computed') return;
    expect(result.gapDaysBetween).toBe(28);
  });

  it('a single snapshot — the product’s actual state — gets insufficient_history, not a change of zero', () => {
    const series = seriesOf([observe(entity, period('2026-10-01', '2026-10-31'), totals({ cost: 300, clicks: 480 }))]);
    const result = periodOverPeriod(series, 'cpc');
    expect(result.status).toBe('insufficient_history');
    if (result.status !== 'insufficient_history') return;
    expect(result.required).toBe(2);
    expect(result.available).toBe(1);
  });

  it('two periods with only one usable value is insufficient, not a comparison against null', () => {
    const series = seriesOf([
      observe(entity, period('2026-09-01', '2026-09-30'), totals({ clicks: 500, conversions: 25 })),
      observe(entity, period('2026-10-01', '2026-10-31'), totals({ clicks: 480 })),
    ]);
    const result = periodOverPeriod(series, 'cpa');
    expect(result.status).toBe('insufficient_history');
  });

  it('an unknown metric is not_comparable — more data would not produce it', () => {
    const result = periodOverPeriod(twoMonths(), 'qualityScore' as HistoryMetric);
    expect(result.status).toBe('not_comparable');
  });
});

/* ───────────── capability thresholds ───────────── */

describe('every capability below its threshold returns insufficient_history', () => {
  const entity = ref('acct:test:acme');

  function monthlySeries(months: number): ObservationSeries {
    const observations: Observation[] = [];
    for (let index = 0; index < months; index += 1) {
      const year = 2024 + Math.floor(index / 12);
      const month = (index % 12) + 1;
      const start = `${year}-${String(month).padStart(2, '0')}-01`;
      const endDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const end = `${year}-${String(month).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`;
      // Constant values. These are not a simulated account; they are a count
      // of points, which is the only thing a threshold test needs.
      observations.push(observe(entity, period(start, end), totals({ impressions: 1000, clicks: 50, cost: 100 })));
    }
    return seriesOf(observations);
  }

  it('the requirement table covers every declared capability exactly once', () => {
    expect(CAPABILITY_REQUIREMENTS.map((requirement) => requirement.id).sort()).toEqual([...HISTORY_CAPABILITIES].sort());
  });

  it('period-over-period is the only implemented capability', () => {
    expect(implementedCapabilities()).toEqual(['period_over_period']);
  });

  it('only the arithmetic threshold is labelled arithmetic; every other is labelled a judgement call', () => {
    for (const requirement of CAPABILITY_REQUIREMENTS) {
      if (requirement.id === 'period_over_period') {
        expect(requirement.basis).toBe('arithmetic');
        continue;
      }
      expect(requirement.basis).toBe('judgement');
      // The label has to be visible in the printed reasoning, not only in a field.
      expect(requirement.reasoning).toContain('JUDGEMENT CALL');
    }
  });

  it('every unimplemented capability states what blocks it', () => {
    for (const requirement of CAPABILITY_REQUIREMENTS) {
      if (requirement.implemented) {
        expect(requirement.blockedBy).toBeNull();
        continue;
      }
      expect(requirement.blockedBy).toBeTruthy();
      expect(requirement.blockedBy?.length ?? 0).toBeGreaterThan(20);
    }
  });

  const belowThreshold: { capability: HistoryCapability; run: () => { status: string } }[] = [
    { capability: 'trend', run: () => analyzeTrend(monthlySeries(5), 'ctr') },
    { capability: 'change_point', run: () => detectChangePoints(monthlySeries(7), 'ctr') },
    { capability: 'statistical_anomaly', run: () => detectStatisticalAnomalies(monthlySeries(11), 'ctr') },
    { capability: 'forecast', run: () => forecastMetric(monthlySeries(23), 'ctr', 3) },
  ];

  for (const entry of belowThreshold) {
    it(`${entry.capability} one point below its minimum is insufficient_history`, () => {
      const result = entry.run();
      expect(result.status).toBe('insufficient_history');
      const requirement = capabilityRequirement(entry.capability);
      expect((result as { required: number }).required).toBe(requirement.minimum);
      expect((result as { available: number }).available).toBe(requirement.minimum - 1);
      // The caller gets the reasoning, so a report can print why.
      expect((result as { reason: string }).reason).toContain('JUDGEMENT CALL');
    });
  }

  it('clustering below 20 campaigns is insufficient, counted in campaigns not periods', () => {
    const october = period('2026-10-01', '2026-10-31');
    const observations = Array.from({ length: 19 }, (_value, index) =>
      observe(ref(`camp:${index}`, `Campaign ${index}`, 'campaign'), october, totals({ cost: 10, clicks: 5 })),
    );
    const result = clusterCampaigns(observations, ['cpc']);
    expect(result.status).toBe('insufficient_history');
    if (result.status !== 'insufficient_history') return;
    expect(result.unit).toBe('entities');
    expect(result.available).toBe(19);
    expect(result.required).toBe(20);
  });

  it('performance prediction has zero training examples and says so', () => {
    expect(LABELLED_TRAINING_EXAMPLES).toBe(0);
    const result = predictPerformance({ clicks: 500, cost: 250 });
    expect(result.status).toBe('insufficient_history');
    if (result.status !== 'insufficient_history') return;
    expect(result.available).toBe(0);
    expect(result.unit).toBe('labelled_examples');
  });

  it('readiness separates "not enough data" from "not built"', () => {
    const readiness = capabilityReadiness('trend', 100);
    expect(readiness.hasEnoughData).toBe(true);
    expect(readiness.implemented).toBe(false);
  });
});

describe('above the threshold, an unimplemented capability refuses rather than returning a number', () => {
  const entity = ref('acct:test:acme');

  function longSeries(months: number): ObservationSeries {
    const observations: Observation[] = [];
    for (let index = 0; index < months; index += 1) {
      const year = 2022 + Math.floor(index / 12);
      const month = (index % 12) + 1;
      const start = `${year}-${String(month).padStart(2, '0')}-01`;
      const endDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const end = `${year}-${String(month).padStart(2, '0')}-${String(endDay).padStart(2, '0')}`;
      observations.push(observe(entity, period(start, end), totals({ impressions: 1000, clicks: 50, cost: 100 })));
    }
    return seriesOf(observations);
  }

  const series = longSeries(36);

  const results: { name: string; result: { status: string } }[] = [
    { name: 'trend', result: analyzeTrend(series, 'ctr') },
    { name: 'change_point', result: detectChangePoints(series, 'ctr') },
    { name: 'statistical_anomaly', result: detectStatisticalAnomalies(series, 'ctr') },
    { name: 'forecast', result: forecastMetric(series, 'ctr', 6) },
  ];

  for (const entry of results) {
    it(`${entry.name} with 36 aligned months returns not_implemented, never a value`, () => {
      expect(entry.result.status).toBe('not_implemented');
      expect(entry.result).not.toHaveProperty('value');
      expect(entry.result).not.toHaveProperty('slopePerPeriod');
      expect((entry.result as { requires?: string }).requires).toBeTruthy();
    });
  }

  it('clustering with 25 campaigns returns not_implemented, not a set of clusters', () => {
    const october = period('2026-10-01', '2026-10-31');
    const observations = Array.from({ length: 25 }, (_value, index) =>
      observe(ref(`camp:${index}`, `Campaign ${index}`, 'campaign'), october, totals({ cost: 10, clicks: 5 })),
    );
    const result = clusterCampaigns(observations, ['cpc']);
    expect(result.status).toBe('not_implemented');
    expect(result).not.toHaveProperty('clusters');
  });

  it('no refusal ever carries a numeric prediction', () => {
    for (const entry of [...results, { name: 'prediction', result: predictPerformance({}) }]) {
      const keys = Object.keys(entry.result);
      expect(keys).not.toContain('value');
      expect(keys).not.toContain('points');
      expect(keys).not.toContain('anomalies');
      expect(keys).not.toContain('changePoints');
    }
  });
});

/* ───────────── freshness and incremental sync ───────────── */

describe('freshness and incremental sync', () => {
  const entity = ref('acct:test:acme');

  it('calls a recent month fresh and an old one stale, against a stated policy', () => {
    const series = seriesOf([observe(entity, period('2026-10-01', '2026-10-31'), totals({ cost: 100 }))]);
    expect(assessFreshness(series, '2026-11-15').state).toBe('fresh');
    expect(assessFreshness(series, '2027-02-01').state).toBe('stale');
    expect(DEFAULT_FRESHNESS_POLICY.basis).toBe('judgement');
    expect(DEFAULT_FRESHNESS_POLICY.reasoning).toContain('judgement call');
  });

  it('reports unknown rather than guessing when the date it is measured against is unusable', () => {
    const series = seriesOf([observe(entity, period('2026-10-01', '2026-10-31'), totals({ cost: 100 }))]);
    expect(assessFreshness(series, 'last month').state).toBe('unknown');
    expect(assessFreshness(series, '2026-10-15').state).toBe('unknown');
  });

  it('refuses a first sync with no stated start date instead of inventing a backfill window', () => {
    const plan = planIncrementalSync(newSyncCursor('acct:a', 'csv_upload'), '2026-11-15', 30);
    expect(plan.action).toBe('blocked');
    if (plan.action !== 'blocked') return;
    expect(plan.code).toBe('no_start_date');
  });

  it('plans the first window from the stated start date', () => {
    const plan = planIncrementalSync(newSyncCursor('acct:a', 'csv_upload', '2026-09-01'), '2026-11-15', 30);
    expect(plan.action).toBe('fetch');
    if (plan.action !== 'fetch') return;
    expect(plan.period).toEqual(period('2026-09-01', '2026-09-30'));
    expect(plan.restatementRefetch).toBeNull();
  });

  it('does not fetch a period that has not finished', () => {
    const cursor = { ...newSyncCursor('acct:a', 'csv_upload'), throughDate: '2026-10-31' };
    const plan = planIncrementalSync(cursor, '2026-11-10', 30);
    expect(plan.action).toBe('up_to_date');
  });

  it('re-fetches a trailing window with the new period, because conversions backfill', () => {
    const cursor = { ...newSyncCursor('acct:a', 'csv_upload'), throughDate: '2026-10-31' };
    const plan = planIncrementalSync(cursor, '2026-12-05', 30);
    expect(plan.action).toBe('fetch');
    if (plan.action !== 'fetch') return;
    expect(plan.period).toEqual(period('2026-11-01', '2026-11-30'));
    expect(plan.restatementRefetch).toEqual(period('2026-10-25', '2026-10-31'));
    expect(DEFAULT_RESTATEMENT_WINDOW_DAYS).toBe(7);
  });

  it('the restatement re-fetch cannot double-count, because it lands on an existing observation id', () => {
    const october = period('2026-10-01', '2026-10-31');
    const stored = observe(entity, october, totals({ cost: 1000, conversions: 20 }), {
      recordedAt: '2026-11-01T00:00:00.000Z',
    });
    const refetched = observe(entity, october, totals({ cost: 1000, conversions: 24 }), {
      recordedAt: '2026-12-05T00:00:00.000Z',
    });
    const outcome = dedupeObservations([stored, refetched]);
    expect(outcome.accepted).toBe(1);
    expect(outcome.observations[0]?.observed.conversions).toBe(24);
    expect(outcome.observations[0]?.observed.cost).toBe(1000);
  });

  it('the cursor only ever moves forward', () => {
    const cursor = { ...newSyncCursor('acct:a', 'csv_upload'), throughDate: '2026-10-31' };
    const rewound = advanceCursor(cursor, period('2026-09-01', '2026-09-30'), '2026-12-05T00:00:00.000Z');
    expect(rewound.throughDate).toBe('2026-10-31');
    const advanced = advanceCursor(cursor, period('2026-11-01', '2026-11-30'), '2026-12-05T00:00:00.000Z');
    expect(advanced.throughDate).toBe('2026-11-30');
  });

  it('rejects a nonsense cadence rather than planning an empty window', () => {
    const plan = planIncrementalSync(newSyncCursor('acct:a', 'csv_upload', '2026-09-01'), '2026-11-15', 0);
    expect(plan.action).toBe('blocked');
  });
});

/* ───────────── ingest from a real dataset ───────────── */

describe('turning a real CSV dataset into observations', () => {
  const CSV = [
    'Campaign,Date,Impressions,Clicks,Cost,Conversions,Conversion value',
    'Brand,2026-10-01,10000,500,250,25,1000',
    'Generic,2026-10-31,8000,80,400,0,0',
  ].join('\n');

  function dataset() {
    const resolved = resolveConfiguration({ platform: 'google_ads', market: 'global_us' });
    if (!resolved.ok) throw new Error('fixture configuration was rejected');
    return csvAdapter.load({ payload: CSV, reference: 'report.csv', config: resolved.config });
  }

  it('refuses an account with no declared identity, because a CSV has none of its own', () => {
    const result = observationsFromDataset(dataset());
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('unresolvable_identity');
  });

  it('produces one account observation and one per campaign when a key is declared', () => {
    const result = observationsFromDataset(dataset(), { declaredAccountKey: 'acme-ltd' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.account.period).toEqual(period('2026-10-01', '2026-10-31'));
    expect(result.account.observed.cost).toBe(650);
    expect(result.campaigns).toHaveLength(2);
    expect(result.skipped).toEqual([]);
    expect(result.campaignIdentities.every((identity) => identity.strategy === 'campaign_normalized_name')).toBe(true);
    // Every campaign key is fragile, and the result says so rather than implying otherwise.
    expect(result.campaignIdentities.every((identity) => identity.strength === 'fragile')).toBe(true);
  });

  it('refuses a dataset whose period is a label rather than a date range', () => {
    const resolved = resolveConfiguration({
      platform: 'google_ads',
      market: 'global_us',
      reportingPeriod: 'Last 30 days',
    });
    if (!resolved.ok) throw new Error('fixture configuration was rejected');
    const loaded = csvAdapter.load({ payload: CSV, reference: 'report.csv', config: resolved.config });
    const result = observationsFromDataset(loaded, { declaredAccountKey: 'acme-ltd' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('no_period');
    expect(result.message).toContain('Last 30 days');
  });

  it('two ingests of the same export collapse to one observation', () => {
    const first = observationsFromDataset(dataset(), { declaredAccountKey: 'acme-ltd', recordedAt: '2026-11-01T00:00:00.000Z' });
    const second = observationsFromDataset(dataset(), { declaredAccountKey: 'acme-ltd', recordedAt: '2026-12-01T00:00:00.000Z' });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    const outcome = dedupeObservations([first.account, second.account]);
    expect(outcome.accepted).toBe(1);
    expect(outcome.observations[0]?.observed.cost).toBe(650);
  });

  it('the observation id is deterministic for the same entity, period and source', () => {
    const october = period('2026-10-01', '2026-10-31');
    expect(observationId('acct:x', october, 'csv_upload')).toBe(observationId('acct:x', october, 'csv_upload'));
    expect(observationId('acct:x', october, 'csv_upload')).not.toBe(observationId('acct:y', october, 'csv_upload'));
  });
});

/* ───────────── the honest disclaimer, asserted ───────────── */

describe('the history module is not wired into the analysis pipeline', () => {
  /**
   * This test exists to keep a sentence in HISTORICAL_AND_ML.md true.
   *
   * The module is deliberately disconnected: there is no history store, so
   * calling it from the request path would compute an observation and throw
   * it away while making the product look as though it kept history. If this
   * test ever fails because history WAS wired in, the documentation and this
   * test both need updating — in that order.
   */
  it('nothing outside src/history imports it', () => {
    const root = join(__dirname, '..', 'src');
    const offenders: string[] = [];

    const walk = (directory: string): void => {
      for (const name of readdirSync(directory)) {
        const path = join(directory, name);
        if (statSync(path).isDirectory()) {
          if (name !== 'history') walk(path);
          continue;
        }
        if (!name.endsWith('.ts')) continue;
        const source = readFileSync(path, 'utf8');
        if (/from '\.{1,2}\/(?:\.\.\/)*history(?:\/[^']*)?'/.test(source)) offenders.push(path);
      }
    };

    walk(root);
    expect(offenders).toEqual([]);
  });
});
