/**
 * Benchmark engine tests.
 *
 * Every record and source here is a FIXTURE defined in this file. Nothing
 * imports the real seed data — it may be empty, partial, or not yet authored,
 * and these guarantees must hold regardless.
 */

import { describe, expect, it } from 'vitest';
import type {
  BenchmarkRecord,
  BenchmarkSource,
  CampaignType,
  Market,
  MetricKey,
  Platform,
} from '../src/contracts/audit';
import { METRIC_DIRECTION, METRICS, MONEY_METRICS } from '../src/contracts/audit';
import { findBenchmark, diagnoseMiss } from '../src/benchmarks/matching';
import { compareToBenchmark, compareAll, assessDifference } from '../src/benchmarks/comparison';
import { getBenchmarkAvailability } from '../src/benchmarks/index';
import { INDUSTRIES, findIndustry, isKnownIndustry } from '../src/benchmarks/taxonomy';

/* ───────────────────────── fixtures ───────────────────────── */

const SRC_US: BenchmarkSource = {
  id: 'src-us',
  name: 'US Search Benchmarks 2025',
  url: 'https://example.test/us-2025',
  publishedAt: '2025-03-01',
  collectionPeriod: '2024-01-01/2024-12-31',
  methodology: 'median of 13,474 US search campaigns',
  sampleSize: 13474,
  market: 'global_us',
  platform: 'google_ads',
  confidence: 'verified',
};

const SRC_US_META: BenchmarkSource = {
  ...SRC_US,
  id: 'src-us-meta',
  name: 'US Meta Benchmarks 2025',
  platform: 'meta_ads',
};

const SRC_PK: BenchmarkSource = {
  ...SRC_US,
  id: 'src-pk',
  name: 'Pakistan Search Benchmarks 2025',
  market: 'pakistan',
  sampleSize: 420,
};

const SRC_PK_WEAK: BenchmarkSource = {
  ...SRC_PK,
  id: 'src-pk-weak',
  name: 'Pakistan Agency Aggregate',
  methodology: 'aggregate of agency accounts, method not stated',
  sampleSize: null,
  confidence: 'indicative',
};

const SOURCES: BenchmarkSource[] = [SRC_US, SRC_US_META, SRC_PK, SRC_PK_WEAK];

function record(partial: Partial<BenchmarkRecord> & { metric: MetricKey; value: number }): BenchmarkRecord {
  return {
    market: 'global_us',
    platform: 'google_ads',
    industry: 'dental',
    campaignType: null,
    currency: null,
    sourceId: SRC_US.id,
    confidence: 'verified',
    datasetVersion: 'test-v1',
    ...partial,
  };
}

/* ───────────────────────── taxonomy ───────────────────────── */

describe('taxonomy', () => {
  // `slug` became `id` when the taxonomy moved into the config registry and
  // this file became a shim over it. Same values, one field name.
  it('exposes kebab-case ids with labels and includes `other`', () => {
    expect(INDUSTRIES.length).toBeGreaterThan(5);
    expect(INDUSTRIES.length).toBeLessThan(30); // honest, not invented
    for (const industry of INDUSTRIES) {
      expect(industry.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(industry.label.length).toBeGreaterThan(0);
    }
    expect(INDUSTRIES.some((i) => i.id === 'other')).toBe(true);
    const ids = INDUSTRIES.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('resolves ids, aliases and loose spellings', () => {
    expect(findIndustry('dental')?.id).toBe('dental');
    expect(findIndustry('Real Estate')?.id).toBe('real-estate');
    expect(findIndustry('law_firm')?.id).toBe('legal-services');
    expect(findIndustry('E-Commerce')?.id).toBe('ecommerce');
    expect(findIndustry('  HVAC ')?.id).toBe('home-services');
    expect(findIndustry('intergalactic-mining')).toBeNull();
    expect(findIndustry(null)).toBeNull();
    expect(findIndustry('')).toBeNull();
  });

  it('isKnownIndustry mirrors findIndustry', () => {
    expect(isKnownIndustry('healthcare')).toBe(true);
    expect(isKnownIndustry('nonsense-vertical')).toBe(false);
    expect(isKnownIndustry(null)).toBe(false);
  });
});

/* ───────────────────────── cascade ───────────────────────── */

describe('findBenchmark — precision cascade', () => {
  const exactRec = record({ metric: 'ctr', value: 6, industry: 'dental', campaignType: 'search' });
  const industryRec = record({ metric: 'ctr', value: 5, industry: 'dental', campaignType: null });
  const campaignRec = record({ metric: 'ctr', value: 4, industry: 'other', campaignType: 'search' });
  const broadRec = record({ metric: 'ctr', value: 3, industry: 'other', campaignType: null });

  const query = {
    market: 'global_us' as Market,
    platform: 'google_ads' as Platform,
    industry: 'dental',
    campaignType: 'search' as CampaignType,
    metric: 'ctr' as MetricKey,
  };

  it('returns `exact` when industry + campaign type both match', () => {
    const match = findBenchmark([broadRec, campaignRec, industryRec, exactRec], query);
    expect(match?.precision).toBe('exact');
    expect(match?.record.value).toBe(6);
  });

  it('falls back to `industry` when no campaign-type-specific record exists', () => {
    const match = findBenchmark([broadRec, campaignRec, industryRec], query);
    expect(match?.precision).toBe('industry');
    expect(match?.record.value).toBe(5);
  });

  it('falls back to `campaign_type` when the industry is absent', () => {
    const match = findBenchmark([broadRec, campaignRec], query);
    expect(match?.precision).toBe('campaign_type');
    expect(match?.record.value).toBe(4);
  });

  it('falls back to `platform_market` as the last resort', () => {
    const match = findBenchmark([broadRec], query);
    expect(match?.precision).toBe('platform_market');
    expect(match?.record.value).toBe(3);
  });

  it('returns null when nothing in the dataset covers the metric', () => {
    expect(findBenchmark([record({ metric: 'cpc', value: 2 })], query)).toBeNull();
  });

  it('returns null on an empty dataset and never throws', () => {
    expect(() => findBenchmark([], query)).not.toThrow();
    expect(findBenchmark([], query)).toBeNull();
  });

  it('skips tiers it cannot test instead of claiming them', () => {
    // No industry on the query ⇒ `exact` and `industry` are untestable.
    const noIndustry = findBenchmark([exactRec, industryRec, campaignRec], { ...query, industry: null });
    expect(noIndustry?.precision).toBe('campaign_type');

    // No campaign type ⇒ `exact` and `campaign_type` are untestable.
    const noCampaign = findBenchmark([exactRec, industryRec], { ...query, campaignType: null });
    expect(noCampaign?.precision).toBe('industry');
  });

  it('ignores records whose confidence is `insufficient`', () => {
    const gap = record({ metric: 'ctr', value: 9, industry: 'dental', campaignType: 'search', confidence: 'insufficient' });
    expect(findBenchmark([gap], query)).toBeNull();
    const match = findBenchmark([gap, industryRec], query);
    expect(match?.record.value).toBe(5);
  });

  it('matches industries written differently on record and query', () => {
    const loose = record({ metric: 'ctr', value: 7, industry: 'Real Estate' as string, campaignType: 'search' });
    const match = findBenchmark([loose], { ...query, industry: 'real-estate' });
    expect(match?.precision).toBe('exact');
  });
});

/* ──────────── the boundary that must not bend ──────────── */

describe('market and platform are never relaxed', () => {
  it('a pakistan query never returns a global_us record', () => {
    const usOnly: BenchmarkRecord[] = [
      record({ metric: 'cpc', value: 2.5, market: 'global_us', industry: 'dental', campaignType: 'search', currency: 'USD' }),
      record({ metric: 'cpc', value: 2.9, market: 'global_us', industry: 'other', campaignType: null, currency: 'USD' }),
    ];

    const match = findBenchmark(usOnly, {
      market: 'pakistan',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      metric: 'cpc',
    });

    expect(match).toBeNull();
  });

  it('never leaks a global_us record into a pakistan query even when pakistan data exists for other metrics', () => {
    const mixed: BenchmarkRecord[] = [
      record({ metric: 'cpc', value: 2.5, market: 'global_us', currency: 'USD' }),
      record({ metric: 'ctr', value: 4.1, market: 'pakistan', sourceId: SRC_PK.id }),
    ];
    const match = findBenchmark(mixed, {
      market: 'pakistan',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      metric: 'cpc',
    });
    expect(match).toBeNull();
  });

  it('a meta query never returns a google_ads record', () => {
    const googleOnly: BenchmarkRecord[] = [
      record({ metric: 'ctr', value: 6.1, platform: 'google_ads', industry: 'dental', campaignType: 'search' }),
      record({ metric: 'ctr', value: 3.2, platform: 'google_ads', industry: 'other', campaignType: null }),
    ];

    const match = findBenchmark(googleOnly, {
      market: 'global_us',
      platform: 'meta_ads',
      industry: 'dental',
      campaignType: 'social',
      metric: 'ctr',
    });

    expect(match).toBeNull();
  });

  it('a google query never returns a meta record', () => {
    const metaOnly = [record({ metric: 'ctr', value: 0.9, platform: 'meta_ads', sourceId: SRC_US_META.id })];
    const match = findBenchmark(metaOnly, {
      market: 'global_us',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      metric: 'ctr',
    });
    expect(match).toBeNull();
  });

  it('every returned record carries the queried market and platform, across the whole cascade', () => {
    const everything: BenchmarkRecord[] = [];
    for (const market of ['global_us', 'pakistan'] as Market[]) {
      for (const platform of ['google_ads', 'meta_ads'] as Platform[]) {
        for (const industry of ['dental', 'legal-services', 'other']) {
          for (const campaignType of ['search', 'social', null] as (CampaignType | null)[]) {
            for (const metric of METRICS) {
              everything.push(record({ metric, value: 1 + everything.length / 1000, market, platform, industry, campaignType }));
            }
          }
        }
      }
    }

    for (const market of ['global_us', 'pakistan'] as Market[]) {
      for (const platform of ['google_ads', 'meta_ads'] as Platform[]) {
        for (const industry of ['dental', 'ecommerce', null]) {
          for (const campaignType of ['search', 'video', null] as (CampaignType | null)[]) {
            for (const metric of METRICS) {
              const match = findBenchmark(everything, { market, platform, industry, campaignType, metric });
              expect(match).not.toBeNull();
              expect(match!.record.market).toBe(market);
              expect(match!.record.platform).toBe(platform);
              expect(match!.record.metric).toBe(metric);
            }
          }
        }
      }
    }
  });
});

/* ───────────────── confidence preference ───────────────── */

describe('confidence preference', () => {
  it('prefers verified over indicative at equal precision', () => {
    const indicative = record({ metric: 'cpc', value: 11, market: 'pakistan', industry: 'dental', campaignType: 'search', confidence: 'indicative', sourceId: SRC_PK_WEAK.id, currency: 'PKR' });
    const verified = record({ metric: 'cpc', value: 22, market: 'pakistan', industry: 'dental', campaignType: 'search', confidence: 'verified', sourceId: SRC_PK.id, currency: 'PKR' });

    // indicative listed first — order must not win over confidence
    const match = findBenchmark([indicative, verified], {
      market: 'pakistan',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      metric: 'cpc',
    });

    expect(match?.precision).toBe('exact');
    expect(match?.record.confidence).toBe('verified');
    expect(match?.record.value).toBe(22);
  });

  it('does not let a verified record at a looser tier beat an indicative exact match', () => {
    const indicativeExact = record({ metric: 'ctr', value: 5, industry: 'dental', campaignType: 'search', confidence: 'indicative' });
    const verifiedBroad = record({ metric: 'ctr', value: 3, industry: 'other', campaignType: null, confidence: 'verified' });

    const match = findBenchmark([verifiedBroad, indicativeExact], {
      market: 'global_us',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      metric: 'ctr',
    });

    expect(match?.precision).toBe('exact');
    expect(match?.record.confidence).toBe('indicative');
  });
});

/* ───────────────── direction awareness ───────────────── */

/**
 * Narrows once. Calling `compare()` twice inside one assertion defeats
 * TypeScript's discriminated-union narrowing and silently weakens the check.
 */
function expectComparison(
  result: ReturnType<typeof compare>,
  property: 'assessment' | 'differencePct',
  expected: unknown,
): void {
  expect(result.available).toBe(true);
  if (!result.available) return;
  expect(result[property]).toBe(expected);
}

describe('compareToBenchmark — direction awareness', () => {
  function compare(metric: MetricKey, actual: number, benchmark: number) {
    // Money metrics are only compared when BOTH currencies are known, so the
    // direction fixtures state both. Direction is what these tests are about.
    const rec = record({
      metric,
      value: benchmark,
      campaignType: 'search',
      currency: MONEY_METRICS.includes(metric) ? 'USD' : null,
    });
    return compareToBenchmark(metric, actual, { record: rec, precision: 'exact' }, SRC_US, { currency: 'USD' });
  }

  it('a CPC BELOW benchmark is better; above is worse', () => {
    const low = compare('cpc', 1, 2);
    expect(low.available).toBe(true);
    expect(low.available && low.assessment).toBe('better');
    expect(low.available && low.differencePct).toBe(-50);

    const high = compare('cpc', 4, 2);
    expect(high.available && high.assessment).toBe('worse');
    expect(high.available && high.differencePct).toBe(100);
  });

  it('a CTR BELOW benchmark is worse; above is better', () => {
    expectComparison(compare('ctr', 1, 5), 'assessment', 'worse');
    expectComparison(compare('ctr', 9, 5), 'assessment', 'better');
  });

  it('a high CPA is worse; a low CPA is better', () => {
    expectComparison(compare('cpa', 200, 100), 'assessment', 'worse');
    expectComparison(compare('cpa', 50, 100), 'assessment', 'better');
  });

  it('a high ROAS is better; a low ROAS is worse', () => {
    expectComparison(compare('roas', 8, 4), 'assessment', 'better');
    expectComparison(compare('roas', 2, 4), 'assessment', 'worse');
  });

  it('a high CPM is worse; a high conversion rate is better', () => {
    expectComparison(compare('cpm', 20, 10), 'assessment', 'worse');
    expectComparison(compare('conversionRate', 10, 5), 'assessment', 'better');
  });

  it('every metric, both directions, agrees with METRIC_DIRECTION', () => {
    for (const metric of METRICS) {
      const higherIsBetter = METRIC_DIRECTION[metric] === 'higher_is_better';
      const above = compare(metric, 200, 100);
      const below = compare(metric, 50, 100);
      expect(above.available && above.assessment).toBe(higherIsBetter ? 'better' : 'worse');
      expect(below.available && below.assessment).toBe(higherIsBetter ? 'worse' : 'better');
    }
  });

  it('assessDifference is the single source of direction truth', () => {
    expect(assessDifference('cpc', -30)).toBe('better');
    expect(assessDifference('ctr', -30)).toBe('worse');
    expect(assessDifference('cpc', 0)).toBe('in_line');
  });
});

/* ───────────────── in_line band ───────────────── */

describe('in_line tolerance', () => {
  function compare(metric: MetricKey, actual: number, benchmark: number) {
    return compareToBenchmark(
      metric,
      actual,
      {
        record: record({ metric, value: benchmark, currency: MONEY_METRICS.includes(metric) ? 'USD' : null }),
        precision: 'industry',
      },
      SRC_US,
      { currency: 'USD' },
    );
  }

  it('treats anything within ±10% as in_line', () => {
    for (const actual of [90, 95, 100, 105, 110]) {
      const result = compare('cpc', actual, 100);
      expect(result.available && result.assessment).toBe('in_line');
    }
    for (const actual of [90, 100, 110]) {
      const result = compare('ctr', actual, 100);
      expect(result.available && result.assessment).toBe('in_line');
    }
  });

  it('breaks out of in_line just past the band', () => {
    expectComparison(compare('cpc', 89, 100), 'assessment', 'better');
    expectComparison(compare('cpc', 111, 100), 'assessment', 'worse');
    expectComparison(compare('ctr', 89, 100), 'assessment', 'worse');
    expectComparison(compare('ctr', 111, 100), 'assessment', 'better');
  });
});

/* ───────────────── unavailability ───────────────── */

describe('compareToBenchmark — unavailable outcomes', () => {
  it('a null actual is metric_unavailable and is NEVER coerced to 0', () => {
    const rec = record({ metric: 'cpa', value: 120, currency: 'USD' });
    const result = compareToBenchmark('cpa', null, { record: rec, precision: 'exact' }, SRC_US);
    expect(result.available).toBe(false);
    expect(!result.available && result.reason).toBe('metric_unavailable');
    expect(!result.available && result.actual).toBeNull();
    expect(result).not.toHaveProperty('benchmark');
    expect(JSON.stringify(result)).not.toContain(':0');
  });

  it('NaN and Infinity are treated as missing, not as numbers', () => {
    const rec = record({ metric: 'cpc', value: 2 });
    for (const bad of [NaN, Infinity, -Infinity]) {
      const result = compareToBenchmark('cpc', bad, { record: rec, precision: 'exact' }, SRC_US);
      expect(!result.available && result.reason).toBe('metric_unavailable');
      expect(!result.available && result.actual).toBeNull();
    }
  });

  it('no match is unavailable with a benchmark reason, keeping the actual', () => {
    const result = compareToBenchmark('ctr', 3.4, null, undefined);
    expect(result.available).toBe(false);
    expect(!result.available && result.actual).toBe(3.4);
    expect(!result.available && result.reason).toBe('no_benchmark_for_metric');
  });

  it('uses the most specific reason when context is supplied', () => {
    const usRecords = [record({ metric: 'ctr', value: 5 })];

    const wrongMarket = compareToBenchmark('ctr', 3, null, undefined, {
      records: usRecords,
      market: 'pakistan',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
    });
    expect(!wrongMarket.available && wrongMarket.reason).toBe('no_benchmark_for_market');

    const missingMetric = compareToBenchmark('roas', 3, null, undefined, {
      records: usRecords,
      market: 'global_us',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
    });
    expect(!missingMetric.available && missingMetric.reason).toBe('no_benchmark_for_metric');

    const missingIndustry = compareToBenchmark('roas', 3, null, undefined, {
      records: usRecords,
      market: 'global_us',
      platform: 'google_ads',
      industry: 'travel',
      campaignType: 'search',
    });
    expect(!missingIndustry.available && missingIndustry.reason).toBe('no_benchmark_for_industry');
  });

  it('a record whose source is missing from the register is unavailable, not unattributed', () => {
    const orphan = record({ metric: 'cpc', value: 2, sourceId: 'src-that-does-not-exist', currency: 'USD' });
    const result = compareToBenchmark('cpc', 1, { record: orphan, precision: 'exact' }, undefined);
    expect(result.available).toBe(false);
    expect(!result.available && result.reason).toBe('no_benchmark_for_metric');
    expect(result).not.toHaveProperty('benchmark');
  });

  it('refuses a source whose id does not match the record', () => {
    const rec = record({ metric: 'cpc', value: 2, sourceId: SRC_PK.id });
    const result = compareToBenchmark('cpc', 1, { record: rec, precision: 'exact' }, SRC_US);
    expect(result.available).toBe(false);
  });

  it('refuses to divide by a zero or negative benchmark', () => {
    for (const value of [0, -5]) {
      const rec = record({ metric: 'cpc', value });
      const result = compareToBenchmark('cpc', 1, { record: rec, precision: 'exact' }, SRC_US);
      expect(result.available).toBe(false);
    }
  });

  it('attaches the full source and dataset version when available', () => {
    const rec = record({ metric: 'cpc', value: 2, currency: 'USD', campaignType: 'search' });
    const result = compareToBenchmark('cpc', 1.5, { record: rec, precision: 'exact' }, SRC_US, { currency: 'USD' });
    expect(result.available).toBe(true);
    if (result.available) {
      expect(result.source).toEqual(SRC_US);
      expect(result.source.url).toBe('https://example.test/us-2025');
      expect(result.currency).toBe('USD');
      expect(result.datasetVersion).toBe('test-v1');
      expect(result.precision).toBe('exact');
    }
  });
});

/* ───────────────── compareAll ───────────────── */

describe('compareAll', () => {
  const records: BenchmarkRecord[] = [
    record({ metric: 'ctr', value: 5, industry: 'dental', campaignType: 'search' }),
    record({ metric: 'cpc', value: 2, industry: 'dental', campaignType: 'search', currency: 'USD' }),
  ];

  it('returns one entry per requested metric, available or not', () => {
    const results = compareAll({
      market: 'global_us',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      actuals: { ctr: 10, cpc: 1, cpa: null },
      records,
      sources: SOURCES,
      currency: 'USD',
    });

    expect(results).toHaveLength(METRICS.length);
    expect(results.map((r) => r.metric)).toEqual([...METRICS]);

    const ctr = results.find((r) => r.metric === 'ctr')!;
    expect(ctr.available && ctr.assessment).toBe('better');

    const cpc = results.find((r) => r.metric === 'cpc')!;
    expect(cpc.available && cpc.assessment).toBe('better');

    const cpa = results.find((r) => r.metric === 'cpa')!;
    expect(cpa.available).toBe(false);
    expect(!cpa.available && cpa.reason).toBe('metric_unavailable');

    const roas = results.find((r) => r.metric === 'roas')!;
    expect(roas.available).toBe(false);
    expect(!roas.available && roas.reason).toBe('metric_unavailable'); // no actual supplied
  });

  it('an EMPTY dataset makes every comparison unavailable and throws nothing', () => {
    const run = () =>
      compareAll({
        market: 'pakistan',
        platform: 'meta_ads',
        industry: 'ecommerce',
        campaignType: 'social',
        actuals: { ctr: 1.2, cpc: 30, cpm: 150, conversionRate: 2, cpa: 900, roas: 3 },
        records: [],
        sources: [],
      });

    expect(run).not.toThrow();
    const results = run();
    expect(results).toHaveLength(METRICS.length);
    for (const result of results) {
      expect(result.available).toBe(false);
      expect(!result.available && result.reason).toBe('no_benchmark_for_market');
    }
  });

  it('an empty SOURCE register blocks attribution even when records exist', () => {
    const results = compareAll({
      market: 'global_us',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      actuals: { ctr: 10 },
      records,
      sources: [],
    });
    const ctr = results.find((r) => r.metric === 'ctr')!;
    expect(ctr.available).toBe(false);
  });

  it('never crosses the market boundary in bulk', () => {
    const results = compareAll({
      market: 'pakistan',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      actuals: { ctr: 4, cpc: 20 },
      records, // global_us only
      sources: SOURCES,
    });
    for (const result of results) {
      expect(result.available).toBe(false);
    }
  });
});

/* ───────────────── availability ───────────────── */

describe('getBenchmarkAvailability', () => {
  const records: BenchmarkRecord[] = [
    record({ metric: 'ctr', value: 5, industry: 'dental', campaignType: null }),
    record({ metric: 'cpc', value: 2, industry: 'other', campaignType: null, currency: 'USD' }),
    record({ metric: 'roas', value: 4, market: 'pakistan', industry: 'dental', campaignType: null, sourceId: SRC_PK.id }),
  ];

  it('reports which metrics are covered before any upload', () => {
    const availability = getBenchmarkAvailability('global_us', 'google_ads', 'dental', {
      records,
      sources: SOURCES,
      datasetVersion: 'test-v1',
    });

    // Only ctr. The cpc record is the cross-industry (`other`) one, and this
    // query named an industry — promising coverage from it is what produced
    // the Automotive bug, so availability no longer counts it.
    expect(availability.availableMetrics).toEqual(['ctr']);
    expect(availability.unavailableMetrics).toContain('roas');
    expect(availability.coverage).toBeCloseTo(1 / METRICS.length);

    const ctr = availability.metrics.find((m) => m.metric === 'ctr')!;
    expect(ctr.bestPrecision).toBe('industry');
    expect(ctr.sourceName).toBe(SRC_US.name);

    const cpc = availability.metrics.find((m) => m.metric === 'cpc')!;
    expect(cpc.available).toBe(false);
    expect(cpc.reason).toBe('no_benchmark_for_industry');
    expect(cpc.detail).toBe('industry_relaxation_refused');
    expect(cpc.sourceName).toBeNull();

    const roas = availability.metrics.find((m) => m.metric === 'roas')!;
    expect(roas.available).toBe(false);
    expect(roas.reason).toBe('no_benchmark_for_metric');
  });

  it('does not report pakistan coverage from global_us data', () => {
    const availability = getBenchmarkAvailability('pakistan', 'google_ads', 'dental', {
      records,
      sources: SOURCES,
    });
    expect(availability.availableMetrics).toEqual(['roas']);
    expect(availability.unavailableMetrics).toContain('ctr');
    expect(availability.unavailableMetrics).toContain('cpc');
  });

  it('reports zero coverage on an empty dataset without throwing', () => {
    const availability = getBenchmarkAvailability('pakistan', 'meta_ads', 'ecommerce', {
      records: [],
      sources: [],
    });
    expect(availability.coverage).toBe(0);
    expect(availability.availableMetrics).toEqual([]);
    expect(availability.unavailableMetrics).toEqual([...METRICS]);
    expect(availability.summary).toContain('No benchmarks available');
    for (const row of availability.metrics) {
      expect(row.reason).toBe('no_benchmark_for_market');
    }
  });

  it('flags an unrecognised industry without discarding it', () => {
    const availability = getBenchmarkAvailability('global_us', 'google_ads', 'underwater-basket-weaving', {
      records,
      sources: SOURCES,
    });
    expect(availability.industryRecognised).toBe(false);
    expect(availability.industry).toBe('underwater-basket-weaving');
  });

  it('works against the live dataset, however empty it may be', () => {
    expect(() => getBenchmarkAvailability('pakistan', 'meta_ads', null)).not.toThrow();
    const availability = getBenchmarkAvailability('global_us', 'google_ads', 'dental');
    expect(availability.metrics).toHaveLength(METRICS.length);
    expect(availability.coverage).toBeGreaterThanOrEqual(0);
    expect(availability.coverage).toBeLessThanOrEqual(1);
  });
});

/* ───────────────── diagnoseMiss ───────────────── */

describe('diagnoseMiss', () => {
  it('returns null when a match was in fact possible', () => {
    const records = [record({ metric: 'ctr', value: 5 })];
    expect(
      diagnoseMiss(records, {
        market: 'global_us',
        platform: 'google_ads',
        industry: 'legal-services',
        campaignType: 'search',
        metric: 'ctr',
      }),
    ).toBeNull();
  });

  it('calls an empty dataset a market miss', () => {
    expect(
      diagnoseMiss([], {
        market: 'pakistan',
        platform: 'google_ads',
        industry: null,
        campaignType: null,
        metric: 'ctr',
      }),
    ).toBe('no_benchmark_for_market');
  });

  it('treats a platform with no data as a market/platform miss', () => {
    const records = [record({ metric: 'ctr', value: 5, platform: 'google_ads' })];
    expect(
      diagnoseMiss(records, {
        market: 'global_us',
        platform: 'meta_ads',
        industry: null,
        campaignType: null,
        metric: 'ctr',
      }),
    ).toBe('no_benchmark_for_market');
  });
});

/* ───────────── currency gating on money metrics ───────────── */

describe('money metrics are never compared across currencies', () => {
  const usdRecord = (metric: MetricKey, value: number) =>
    record({ metric, value, currency: 'USD', campaignType: 'search' });

  it('withholds cpc, cpm and cpa when the account currency is unknown', () => {
    for (const metric of ['cpc', 'cpm', 'cpa'] as const) {
      const result = compareToBenchmark(metric, 50, { record: usdRecord(metric, 2), precision: 'exact' }, SRC_US);
      expect(result.available).toBe(false);
      expect(!result.available && result.reason).toBe('currency_unknown');
    }
  });

  it('withholds a money metric when the currencies differ', () => {
    const result = compareToBenchmark(
      'cpc',
      320,
      { record: usdRecord('cpc', 2), precision: 'exact' },
      SRC_US,
      { currency: 'PKR' },
    );
    expect(result.available).toBe(false);
    // 320 PKR is roughly a dollar. Divided by a USD benchmark it reads as
    // 16,000% worse, which is arithmetic on two different units.
    expect(!result.available && result.reason).toBe('currency_mismatch');
  });

  it('compares money metrics when the currencies match, case-insensitively', () => {
    const result = compareToBenchmark(
      'cpc',
      1,
      { record: usdRecord('cpc', 2), precision: 'exact' },
      SRC_US,
      { currency: 'usd' },
    );
    expect(result.available).toBe(true);
    expect(result.available && result.assessment).toBe('better');
  });

  it('leaves ratio metrics alone — a CTR means the same in every currency', () => {
    for (const metric of ['ctr', 'conversionRate', 'roas'] as const) {
      const result = compareToBenchmark(metric, 10, { record: record({ metric, value: 5 }), precision: 'exact' }, SRC_US);
      expect(result.available).toBe(true);
    }
  });

  it('compareAll withholds every money metric when no currency is supplied', () => {
    const results = compareAll({
      market: 'global_us',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      actuals: { ctr: 10, cpc: 1, cpa: 50 },
      records: [
        record({ metric: 'ctr', value: 5, industry: 'dental', campaignType: 'search' }),
        record({ metric: 'cpc', value: 2, industry: 'dental', campaignType: 'search', currency: 'USD' }),
        record({ metric: 'cpa', value: 100, industry: 'dental', campaignType: 'search', currency: 'USD' }),
      ],
      sources: SOURCES,
    });

    const ctr = results.find((r) => r.metric === 'ctr')!;
    expect(ctr.available).toBe(true);

    for (const metric of ['cpc', 'cpa'] as const) {
      const result = results.find((r) => r.metric === metric)!;
      expect(result.available).toBe(false);
      expect(!result.available && result.reason).toBe('currency_unknown');
    }
  });
});

/* ───────────── the shipped dataset actually loads ───────────── */

/**
 * The dataset used to be pulled in with `require()` inside a try/catch. Under
 * the ESM test runner that threw, was swallowed, and left the register empty —
 * so every test that thought it was checking real benchmark behaviour was
 * checking the empty-dataset path instead. These assertions fail loudly if the
 * data ever stops loading again.
 */
describe('shipped dataset', () => {
  it('loads records and sources, not an empty register', async () => {
    const { BENCHMARK_RECORDS, BENCHMARK_SOURCES, DATASET_VERSION, HAS_BENCHMARK_DATASET } =
      await import('../src/benchmarks');

    expect(BENCHMARK_RECORDS.length).toBeGreaterThan(50);
    expect(BENCHMARK_SOURCES.length).toBeGreaterThan(0);
    expect(DATASET_VERSION).not.toBe('unversioned');
    expect(HAS_BENCHMARK_DATASET).toBe(true);
  });

  it('every record cites a source that exists in the register', async () => {
    const { BENCHMARK_RECORDS, BENCHMARK_SOURCES } = await import('../src/benchmarks');
    const ids = new Set(BENCHMARK_SOURCES.map((source) => source.id));
    const orphans = BENCHMARK_RECORDS.filter((record) => !ids.has(record.sourceId));
    expect(orphans).toEqual([]);
  });

  it('every money record states its currency and every ratio record does not', async () => {
    const { BENCHMARK_RECORDS } = await import('../src/benchmarks');
    for (const record of BENCHMARK_RECORDS) {
      if (MONEY_METRICS.includes(record.metric)) {
        expect(record.currency, `${record.industry}/${record.metric}`).toBeTruthy();
      } else {
        expect(record.currency, `${record.industry}/${record.metric}`).toBeNull();
      }
    }
  });

  it('carries no Pakistan record, so nothing can be borrowed for that market', async () => {
    const { BENCHMARK_RECORDS, getBenchmarkAvailability } = await import('../src/benchmarks');
    expect(BENCHMARK_RECORDS.filter((record) => record.market === 'pakistan')).toEqual([]);

    for (const platform of ['google_ads', 'meta_ads'] as const) {
      const availability = getBenchmarkAvailability('pakistan', platform, 'restaurants-food');
      expect(availability.availableMetrics).toEqual([]);
      expect(availability.coverage).toBe(0);
    }

    // And the US dataset is non-empty for the same industry, which is what
    // makes the Pakistan result a real boundary rather than a missing file.
    const us = getBenchmarkAvailability('global_us', 'google_ads', 'restaurants-food');
    expect(us.availableMetrics.length).toBeGreaterThan(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════ *
 * THE AUTOMOTIVE BUG AND THE POLICY THAT CLOSES IT
 * ----------------------------------------------------------------------
 * Selecting Automotive returned the cross-industry CTR of 6.64% — the
 * `other` record, at `platform_market` precision — and the report printed it
 * under an Automotive heading. Everything below exists to make that
 * unreachable, against the REAL dataset rather than fixtures, because the
 * bug was a disagreement between the taxonomy and the shipped data and no
 * fixture can reproduce that.
 * ══════════════════════════════════════════════════════════════════════ */

import { INDUSTRY_DEFINITIONS, benchmarkKeyFor } from '../src/config';
import {
  ALLOW_CROSS_INDUSTRY_FALLBACK_WHEN_INDUSTRY_SUPPLIED,
  resolveIndustryScope,
} from '../src/benchmarks/comparison';
import { industryWasRelaxed } from '../src/benchmarks/matching';
import { validateBenchmarkDataset } from '../src/benchmarks/index';
import { BENCHMARK_RECORDS, BENCHMARK_SOURCES } from '../src/benchmarks';

const PLATFORMS_UNDER_TEST: readonly Platform[] = ['google_ads', 'meta_ads'];

/** Every dataset key a user can actually select, with the label that selects it. */
const SELECTABLE_KEYS: Array<{ selection: string; key: string; label: string }> = INDUSTRY_DEFINITIONS.flatMap(
  (industry) =>
    industry.subcategories.length > 0
      ? industry.subcategories.map((sub) => ({ selection: sub.id, key: sub.id, label: `${industry.label} — ${sub.label}` }))
      : industry.benchmarkKey
        ? [{ selection: industry.id, key: industry.benchmarkKey, label: industry.label }]
        : [],
);

/** Industries that file their data one level down and have no key of their own. */
const PARENT_ONLY = INDUSTRY_DEFINITIONS.filter((industry) => industry.subcategories.length > 0);

const ALL_ACTUALS: Record<MetricKey, number> = {
  ctr: 5,
  cpc: 2,
  cpm: 10,
  conversionRate: 4,
  cpa: 60,
  roas: 3,
};

describe('no industry is ever silently given another industry’s number', () => {
  it('the policy is off, and off is what makes the rest of this block meaningful', () => {
    expect(ALLOW_CROSS_INDUSTRY_FALLBACK_WHEN_INDUSTRY_SUPPLIED).toBe(false);
    expect(industryWasRelaxed('exact')).toBe(false);
    expect(industryWasRelaxed('industry')).toBe(false);
    expect(industryWasRelaxed('campaign_type')).toBe(true);
    expect(industryWasRelaxed('platform_market')).toBe(true);
  });

  it('covers every selectable industry, so this sweep cannot quietly shrink', () => {
    // 22 single-key industries + 2 automotive subcategories at the time of
    // writing. The assertion is on the shape, not the count: every definition
    // must contribute either a key or subcategories, never neither.
    expect(SELECTABLE_KEYS.length).toBe(INDUSTRY_DEFINITIONS.length - PARENT_ONLY.length + PARENT_ONLY.reduce((n, i) => n + i.subcategories.length, 0));
    expect(PARENT_ONLY.map((i) => i.id)).toContain('automotive');
  });

  for (const platform of PLATFORMS_UNDER_TEST) {
    for (const { selection, key, label } of SELECTABLE_KEYS) {
      it(`${platform} / ${label}: every metric is matched on its own industry or declared unavailable`, () => {
        const results = compareAll({
          market: 'global_us',
          platform,
          industry: selection,
          campaignType: null,
          actuals: ALL_ACTUALS,
          records: BENCHMARK_RECORDS,
          sources: BENCHMARK_SOURCES,
          currency: 'USD',
        });

        expect(results).toHaveLength(METRICS.length);

        for (const result of results) {
          if (!result.available) {
            // Unavailable is a complete answer: a reason, no benchmark, no source.
            expect(result.reason).toBeTruthy();
            expect(result).not.toHaveProperty('benchmark');
            expect(result).not.toHaveProperty('source');
            continue;
          }

          // Available ⇒ the industry was actually tested, not relaxed past.
          expect(['exact', 'industry'], `${result.metric} precision`).toContain(result.precision);
          expect(industryWasRelaxed(result.precision)).toBe(false);

          // And the number describes the industry that was asked for.
          expect(result.matchedIndustry, `${result.metric} matched industry`).toBe(key);
          if (key !== 'other') {
            expect(result.matchedIndustry).not.toBe('other');
          }
          expect(result.source.id).toBeTruthy();
        }
      });
    }
  }

  it('getBenchmarkAvailability promises nothing it would later refuse', () => {
    for (const platform of PLATFORMS_UNDER_TEST) {
      for (const { selection, key } of SELECTABLE_KEYS) {
        const availability = getBenchmarkAvailability('global_us', platform, selection);
        expect(availability.benchmarkKey).toBe(key);
        for (const row of availability.metrics) {
          if (!row.available) continue;
          expect(['exact', 'industry'], `${platform}/${key}/${row.metric}`).toContain(row.bestPrecision);
        }
      }
    }
  });

  it('the cross-industry CTR of 6.64% is in the dataset, and no industry query returns it', () => {
    // The exact number from the bug report. It exists — under `other` and
    // under apparel — which is why the failure looked so plausible.
    const crossIndustry = BENCHMARK_RECORDS.filter((r) => r.industry === 'other' && r.metric === 'ctr');
    expect(crossIndustry.length).toBeGreaterThan(0);

    for (const platform of PLATFORMS_UNDER_TEST) {
      for (const { selection, key } of SELECTABLE_KEYS) {
        if (key === 'other') continue;
        const results = compareAll({
          market: 'global_us',
          platform,
          industry: selection,
          campaignType: null,
          actuals: ALL_ACTUALS,
          records: BENCHMARK_RECORDS,
          sources: BENCHMARK_SOURCES,
          currency: 'USD',
        });
        for (const result of results) {
          if (result.available) expect(result.matchedIndustry).not.toBe('other');
        }
      }
    }
  });
});

/* ───────────── automotive, the specific failure ───────────── */

describe('automotive requires a subcategory and never guesses one', () => {
  it('a parent industry with subcategories addresses no dataset key', () => {
    expect(benchmarkKeyFor('automotive')).toBeNull();
    expect(resolveIndustryScope('automotive')).toEqual({
      supplied: true,
      key: null,
      blocked: 'subcategory_required',
    });
  });

  for (const platform of PLATFORMS_UNDER_TEST) {
    it(`${platform}: automotive with no subcategory is unavailable, naming the subcategory requirement`, () => {
      const results = compareAll({
        market: 'global_us',
        platform,
        industry: 'automotive',
        campaignType: null,
        actuals: ALL_ACTUALS,
        records: BENCHMARK_RECORDS,
        sources: BENCHMARK_SOURCES,
        currency: 'USD',
      });

      for (const result of results) {
        expect(result.available).toBe(false);
        if (result.available) continue;
        expect(result.reason).toBe('no_benchmark_for_industry');
        expect(result.detail).toBe('subcategory_required');
      }
      // Not one benchmark figure, not one source, anywhere in the payload.
      expect(JSON.stringify(results)).not.toMatch(/"benchmark":/);
      expect(JSON.stringify(results)).not.toMatch(/wordstream|localiq/i);
    });

    it(`${platform}: availability says so too, and names the two choices`, () => {
      const availability = getBenchmarkAvailability('global_us', platform, 'automotive');
      expect(availability.subcategoryRequired).toBe(true);
      expect(availability.benchmarkKey).toBeNull();
      expect(availability.availableMetrics).toEqual([]);
      expect(availability.summary).toMatch(/subcategory/i);
      expect(availability.summary).toMatch(/Vehicle sales/);
      expect(availability.summary).toMatch(/Repair/);
      for (const row of availability.metrics) {
        expect(row.detail).toBe('subcategory_required');
      }
    });
  }

  it('an alias for the parent is blocked just as the id is', () => {
    for (const alias of ['auto', 'Cars', 'vehicles']) {
      expect(resolveIndustryScope(alias).blocked).toBe('subcategory_required');
    }
  });

  for (const subcategory of INDUSTRY_DEFINITIONS.find((i) => i.id === 'automotive')!.subcategories) {
    for (const platform of PLATFORMS_UNDER_TEST) {
      it(`${platform}: automotive + ${subcategory.id} matches that subcategory's own record`, () => {
        const results = compareAll({
          market: 'global_us',
          platform,
          industry: 'automotive',
          subcategory: subcategory.id,
          campaignType: null,
          actuals: ALL_ACTUALS,
          records: BENCHMARK_RECORDS,
          sources: BENCHMARK_SOURCES,
          currency: 'USD',
        });

        const available = results.filter((r) => r.available);
        expect(available.length).toBeGreaterThan(0);
        for (const result of available) {
          if (!result.available) continue;
          expect(result.matchedIndustry).toBe(subcategory.id);
          expect(result.precision).toBe('industry');
        }
      });
    }
  }

  it('the two subcategories are not the same economics, which is why they are split', () => {
    const cvr = (industry: string) =>
      BENCHMARK_RECORDS.find(
        (r) => r.platform === 'google_ads' && r.industry === industry && r.metric === 'conversionRate',
      )?.value ?? null;

    const forSale = cvr('automotive-for-sale');
    const repair = cvr('automotive-repair-service-parts');
    expect(forSale).not.toBeNull();
    expect(repair).not.toBeNull();
    // A parent-level average of these would describe neither business.
    expect(Math.abs((repair as number) - (forSale as number))).toBeGreaterThan(5);
  });
});

/* ───────────── when NO industry was supplied ───────────── */

describe('a cross-industry figure offered as a cross-industry figure is honest', () => {
  it('returns the platform_market match when the caller named no industry', () => {
    const results = compareAll({
      market: 'global_us',
      platform: 'google_ads',
      industry: null,
      campaignType: null,
      actuals: { ctr: 5 },
      records: BENCHMARK_RECORDS,
      sources: BENCHMARK_SOURCES,
      currency: 'USD',
    });

    const ctr = results.find((r) => r.metric === 'ctr')!;
    expect(ctr.available).toBe(true);
    if (!ctr.available) return;
    // The relaxed tier is returned AND labelled, which is the whole difference
    // between this branch and the Automotive one.
    expect(ctr.precision).toBe('platform_market');
    expect(ctr.matchedIndustry).toBe('other');
    expect(ctr.source.name).toBeTruthy();
  });

  it('an empty string is not an industry selection', () => {
    expect(resolveIndustryScope('   ')).toEqual({ supplied: false, key: null, blocked: null });
    expect(resolveIndustryScope(null).supplied).toBe(false);
  });

  it('but selecting “Other / cross-industry” matches on the industry tier, not by relaxation', () => {
    const results = compareAll({
      market: 'global_us',
      platform: 'google_ads',
      industry: 'other',
      campaignType: null,
      actuals: { ctr: 5 },
      records: BENCHMARK_RECORDS,
      sources: BENCHMARK_SOURCES,
      currency: 'USD',
    });
    const ctr = results.find((r) => r.metric === 'ctr')!;
    expect(ctr.available && ctr.precision).toBe('industry');
    expect(ctr.available && ctr.matchedIndustry).toBe('other');
  });
});

/* ───────────── Pakistan, across the whole taxonomy ───────────── */

describe('Pakistan has no dataset, and every industry is told so the same way', () => {
  for (const platform of PLATFORMS_UNDER_TEST) {
    it(`${platform}: every industry comes back no_benchmark_for_market with nothing quoted`, () => {
      for (const { selection } of SELECTABLE_KEYS) {
        const results = compareAll({
          market: 'pakistan',
          platform,
          industry: selection,
          campaignType: null,
          actuals: ALL_ACTUALS,
          records: BENCHMARK_RECORDS,
          sources: BENCHMARK_SOURCES,
          currency: 'PKR',
        });

        for (const result of results) {
          expect(result.available, `${selection}/${result.metric}`).toBe(false);
          if (result.available) continue;
          expect(result.reason, `${selection}/${result.metric}`).toBe('no_benchmark_for_market');
        }
        // No benchmark value, no source name, no URL — not even a US one.
        const payload = JSON.stringify(results);
        expect(payload).not.toMatch(/"benchmark":/);
        expect(payload).not.toMatch(/wordstream|localiq|adbenchly/i);
        expect(payload).not.toMatch(/https?:\/\//);
      }
    });
  }
});

/* ───────────── platform boundary, against the real dataset ───────────── */

describe('platform is never crossed, checked over every record we ship', () => {
  for (const platform of PLATFORMS_UNDER_TEST) {
    it(`a ${platform} query only ever returns ${platform} records`, () => {
      for (const { key } of SELECTABLE_KEYS) {
        for (const metric of METRICS) {
          for (const campaignType of ['search', 'social', null] as (CampaignType | null)[]) {
            const match = findBenchmark(BENCHMARK_RECORDS, {
              market: 'global_us',
              platform,
              industry: key,
              campaignType,
              metric,
            });
            if (!match) continue;
            expect(match.record.platform, `${key}/${metric}`).toBe(platform);
            expect(match.record.market).toBe('global_us');
            expect(match.record.metric).toBe(metric);
          }
        }
      }
    });
  }

  it('the dataset really does hold both platforms, so the check above has something to fail on', () => {
    for (const platform of PLATFORMS_UNDER_TEST) {
      expect(BENCHMARK_RECORDS.some((r) => r.platform === platform)).toBe(true);
    }
  });
});

/* ───────────── sources are chosen, never combined ───────────── */

describe('two sources on one key are never averaged', () => {
  const SRC_A: BenchmarkSource = { ...SRC_US, id: 'src-a', name: 'Source A' };
  const SRC_B: BenchmarkSource = { ...SRC_US, id: 'src-b', name: 'Source B' };

  const conflicting: BenchmarkRecord[] = [
    record({ metric: 'ctr', value: 4, industry: 'dental', campaignType: 'search', sourceId: 'src-a' }),
    record({ metric: 'ctr', value: 8, industry: 'dental', campaignType: 'search', sourceId: 'src-b' }),
  ];

  it('returns one of the two published figures, never the mean of them', () => {
    const match = findBenchmark(conflicting, {
      market: 'global_us',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      metric: 'ctr',
    });
    expect(match).not.toBeNull();
    expect([4, 8]).toContain(match!.record.value);
    expect(match!.record.value).not.toBe(6); // the mean, which no source published
  });

  it('keeps the attribution of whichever record won', () => {
    const results = compareAll({
      market: 'global_us',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: 'search',
      actuals: { ctr: 5 },
      records: conflicting,
      sources: [SRC_A, SRC_B],
      currency: 'USD',
    });
    const ctr = results.find((r) => r.metric === 'ctr')!;
    expect(ctr.available).toBe(true);
    if (!ctr.available) return;
    const winner = conflicting.find((r) => r.value === ctr.benchmark)!;
    expect(ctr.source.id).toBe(winner.sourceId);
  });

  it('is reported as a dataset defect rather than settled silently by list order', () => {
    const result = validateBenchmarkDataset(conflicting, [SRC_A, SRC_B]);
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.code)).toContain('duplicate_benchmark_key');
  });

  it('the shipped dataset carries no such conflict', () => {
    const keys = BENCHMARK_RECORDS.map(
      (r) => `${r.market}|${r.platform}|${r.industry}|${String(r.campaignType)}|${r.metric}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });
});

/* ───────────── currency gate cannot be walked around ───────────── */

describe('the currency gate', () => {
  it('refuses a money benchmark that does not state its own currency', () => {
    // The old check was `record.currency && …`, so a null currency skipped the
    // comparison entirely and an unlabelled figure was compared to a USD
    // account as though it were dollars.
    for (const metric of MONEY_METRICS) {
      const unlabelled = record({ metric, value: 2, currency: null, campaignType: 'search' });
      const result = compareToBenchmark(metric, 1, { record: unlabelled, precision: 'exact' }, SRC_US, {
        currency: 'USD',
      });
      expect(result.available, metric).toBe(false);
      if (result.available) continue;
      expect(result.reason).toBe('currency_unknown');
      expect(result.detail).toBe('benchmark_currency_missing');
    }
  });

  it('matches currencies through sameCurrency: case and whitespace, nothing looser', () => {
    const rec = record({ metric: 'cpc', value: 2, currency: 'USD', campaignType: 'search' });
    for (const stated of [' usd ', 'Usd', 'USD']) {
      const ok = compareToBenchmark('cpc', 1, { record: rec, precision: 'exact' }, SRC_US, { currency: stated });
      expect(ok.available, stated).toBe(true);
    }
    for (const stated of ['US', 'USDD', 'PKR', 'EUR']) {
      const bad = compareToBenchmark('cpc', 1, { record: rec, precision: 'exact' }, SRC_US, { currency: stated });
      expect(bad.available, stated).toBe(false);
      expect(!bad.available && bad.reason).toBe('currency_mismatch');
    }
  });

  it('cannot be bypassed through compareAll for any money metric', () => {
    const pkrAccount = compareAll({
      market: 'global_us',
      platform: 'google_ads',
      industry: 'dental',
      campaignType: null,
      actuals: ALL_ACTUALS,
      records: BENCHMARK_RECORDS,
      sources: BENCHMARK_SOURCES,
      currency: 'PKR',
    });
    for (const metric of MONEY_METRICS) {
      const result = pkrAccount.find((r) => r.metric === metric)!;
      expect(result.available, metric).toBe(false);
      expect(!result.available && result.reason, metric).toMatch(/^currency_|^no_benchmark_/);
    }
  });
});

/* ───────────── dataset metadata validation ───────────── */

describe('validateBenchmarkDataset', () => {
  it('passes on the shipped dataset', () => {
    const result = validateBenchmarkDataset();
    // Printed in full on failure: a code alone will not tell you what to fix.
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.recordsChecked).toBeGreaterThan(50);
    expect(result.sourcesChecked).toBeGreaterThan(0);
  });

  it('reports a source missing the metadata the spec requires, and invents none of it', () => {
    const malformed: BenchmarkSource = {
      id: 'src-malformed',
      name: '',
      url: 'not-a-url',
      publishedAt: 'sometime in 2026',
      collectionPeriod: '',
      methodology: '',
      sampleSize: null,
      market: 'global_us',
      platform: 'google_ads',
      confidence: 'verified',
    };

    const result = validateBenchmarkDataset([], [malformed]);
    expect(result.ok).toBe(false);
    const codes = result.issues.map((issue) => issue.code);
    expect(codes).toContain('source_name_missing');
    expect(codes).toContain('source_url_invalid');
    expect(codes).toContain('published_at_invalid');
    expect(codes).toContain('collection_period_missing');
    expect(codes).toContain('methodology_missing');
    expect(codes).toContain('sample_size_missing');
    // It reports. It does not patch the fixture into validity.
    expect(malformed.name).toBe('');
    expect(malformed.sampleSize).toBeNull();
  });

  it('reports a malformed record: money without a currency, a ratio carrying one', () => {
    const moneyWithoutCurrency = record({ metric: 'cpa', value: 60, currency: null, campaignType: 'search' });
    const ratioWithCurrency = record({ metric: 'ctr', value: 5, currency: 'USD', campaignType: 'search' });

    const result = validateBenchmarkDataset([moneyWithoutCurrency, ratioWithCurrency], [SRC_US]);
    expect(result.ok).toBe(false);
    const codes = result.issues.map((issue) => issue.code);
    expect(codes).toContain('currency_missing');
    expect(codes).toContain('currency_unexpected');
  });

  it('reports an unattributable record rather than letting it ship', () => {
    const orphan = record({ metric: 'ctr', value: 5, sourceId: 'src-nobody-registered' });
    const result = validateBenchmarkDataset([orphan], [SRC_US]);
    expect(result.issues.map((issue) => issue.code)).toContain('source_unknown');
  });

  it('reports a record citing a source from another market or platform', () => {
    const mislabelled = record({ metric: 'ctr', value: 5, market: 'pakistan', sourceId: SRC_US.id });
    const result = validateBenchmarkDataset([mislabelled], [SRC_US]);
    expect(result.issues.map((issue) => issue.code)).toContain('source_scope_mismatch');
  });

  it('reports a record claiming more confidence than its source has', () => {
    const overclaim = record({ metric: 'ctr', value: 5, confidence: 'verified', sourceId: SRC_PK_WEAK.id, market: 'pakistan' });
    const result = validateBenchmarkDataset([overclaim], [SRC_PK_WEAK]);
    expect(result.issues.map((issue) => issue.code)).toContain('confidence_exceeds_source');
  });

  it('reports a value that cannot be a benchmark', () => {
    for (const value of [0, -1, Number.NaN]) {
      const result = validateBenchmarkDataset([record({ metric: 'ctr', value })], [SRC_US]);
      expect(result.issues.map((issue) => issue.code), String(value)).toContain('value_invalid');
    }
  });

  it('reports a campaign type the platform does not run', () => {
    const impossible = record({ metric: 'ctr', value: 5, platform: 'meta_ads', campaignType: 'search', sourceId: SRC_US_META.id });
    const result = validateBenchmarkDataset([impossible], [SRC_US_META]);
    expect(result.issues.map((issue) => issue.code)).toContain('campaign_type_unsupported');
  });

  it('every shipped record is reachable from the taxonomy, and vice versa', () => {
    const datasetKeys = new Set(BENCHMARK_RECORDS.map((r) => r.industry));
    const reachable = new Set(SELECTABLE_KEYS.map((entry) => entry.key));
    for (const key of datasetKeys) {
      expect(reachable.has(key), `dataset slug “${key}” is not selectable`).toBe(true);
    }
    for (const key of reachable) {
      expect(datasetKeys.has(key), `taxonomy key “${key}” has no record`).toBe(true);
    }
  });
});
