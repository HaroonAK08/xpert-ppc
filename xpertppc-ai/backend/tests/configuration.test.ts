import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import {
  CURRENCY_DEFINITIONS,
  INDUSTRY_DEFINITIONS,
  MARKETS,
  MARKET_DEFINITIONS,
  PLATFORMS,
  benchmarkKeyFor,
  findIndustry,
  reachableBenchmarkKeys,
  resolveConfiguration,
  type ResolvedConfiguration,
  type Market,
  type Platform,
} from '../src/config';
import { BENCHMARK_RECORDS } from '../src/benchmarks';
import { buildAuditReport } from '../src/engines/audit-report';

/**
 * The configuration matrix.
 *
 * One rule, asserted from several directions: what the user chose is what the
 * whole request uses. A selection is never widened to find data, never
 * narrowed to avoid an error, and never replaced by a default.
 *
 * These tests exist because every one of them describes a bug that was real.
 * `automotive` was offered in the form, had no record in the dataset, and the
 * matching cascade answered with the cross-industry figure — which the report
 * then printed under an "Automotive" heading.
 */

const app = createApp();
const FIXTURE = Buffer.from(
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value\n' +
    'Generic,7000,100,400.00,0,0.00\n' +
    'Brand,10888,476,245.12,8,993.48\n',
);

const DATASET_INDUSTRIES = new Set(BENCHMARK_RECORDS.map((record) => record.industry));

/* ───────────── taxonomy ↔ dataset ───────────── */

describe('the taxonomy and the dataset cannot drift apart', () => {
  it('every benchmark key the taxonomy offers exists in the dataset', () => {
    const orphans = reachableBenchmarkKeys().filter((key) => !DATASET_INDUSTRIES.has(key));
    // An offered industry with no record is the automotive bug: the cascade
    // relaxes, finds the cross-industry figure, and the label lies.
    expect(orphans).toEqual([]);
  });

  it('every dataset industry is reachable from the taxonomy', () => {
    const reachable = new Set(reachableBenchmarkKeys());
    const unreachable = [...DATASET_INDUSTRIES].filter((slug) => !reachable.has(slug));
    // Twelve verticals with real data used to be unselectable, so their users
    // silently received the cross-industry figure instead.
    expect(unreachable).toEqual([]);
  });

  it('an industry with subcategories has no benchmark key of its own', () => {
    for (const industry of INDUSTRY_DEFINITIONS) {
      if (industry.subcategories.length > 0) {
        expect(industry.benchmarkKey, industry.id).toBeNull();
        expect(benchmarkKeyFor(industry.id), industry.id).toBeNull();
      } else {
        expect(industry.benchmarkKey, industry.id).toBe(industry.id);
      }
    }
  });

  it('no alias resolves to two different industries', () => {
    const seen = new Map<string, string>();
    for (const industry of INDUSTRY_DEFINITIONS) {
      for (const alias of industry.aliases) {
        const owner = findIndustry(alias);
        expect(owner, `alias "${alias}" resolves nowhere`).not.toBeNull();
        const previous = seen.get(alias);
        expect(previous ?? industry.id, `alias "${alias}" is claimed twice`).toBe(owner?.id);
        seen.set(alias, owner!.id);
      }
    }
  });

  it('an industry id is never shadowed by another industry’s alias', () => {
    for (const industry of INDUSTRY_DEFINITIONS) {
      expect(findIndustry(industry.id)?.id, industry.id).toBe(industry.id);
    }
  });
});

/* ───────────── resolution rejects rather than substitutes ───────────── */

describe('resolveConfiguration rejects what it does not recognise', () => {
  const base = { platform: 'google_ads', market: 'global_us', industry: 'dental', currency: 'USD' };

  it('accepts a supported configuration unchanged', () => {
    const result = resolveConfiguration(base);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.market).toBe('global_us');
    expect(result.config.industry?.id).toBe('dental');
    expect(result.config.currency).toBe('USD');
    expect(result.config.benchmarkKey).toBe('dental');
  });

  it.each([
    ['market', { ...base, market: 'atlantis' }],
    ['market', { ...base, market: undefined }],
    ['industry', { ...base, industry: 'teleportation' }],
    ['currency', { ...base, currency: 'rupees' }],
    ['currency', { ...base, currency: '<b>x</b>' }],
    ['platform', { ...base, platform: 'tiktok_ads' }],
    ['campaignType', { ...base, campaignType: 'telepathy' }],
  ])('rejects an unsupported %s instead of defaulting', (field, input) => {
    const result = resolveConfiguration(input);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.map((issue) => issue.field)).toContain(field);
    // The message is for the person who filled the form.
    expect(result.issues[0]?.message.length).toBeGreaterThan(20);
  });

  it('treats an unselected industry and currency as supported, with notices', () => {
    const result = resolveConfiguration({ platform: 'google_ads', market: 'pakistan' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.industry).toBeNull();
    expect(result.config.currency).toBeNull();
    expect(result.config.notices.map((notice) => notice.code)).toEqual(
      expect.arrayContaining(['industry_not_selected', 'currency_not_stated']),
    );
  });

  it('never infers a currency from the market', () => {
    for (const market of MARKETS) {
      const result = resolveConfiguration({ platform: 'google_ads', market });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.config.currency, market).toBeNull();
    }
    // And no market definition carries one to be inferred from.
    expect(JSON.stringify(MARKET_DEFINITIONS)).not.toMatch(/PKR|defaultCurrency/);
  });

  it('refuses a campaign type the platform does not run', () => {
    const result = resolveConfiguration({ ...base, platform: 'meta_ads', campaignType: 'shopping' });
    expect(result.ok).toBe(false);
  });

  it('rejects a parent industry without its subcategory, and accepts it with one', () => {
    const without = resolveConfiguration({ ...base, industry: 'automotive' });
    expect(without.ok).toBe(false);
    if (!without.ok) expect(without.issues[0]?.code).toBe('subcategory_required');

    for (const subcategory of findIndustry('automotive')!.subcategories) {
      const result = resolveConfiguration({ ...base, industry: 'automotive', subcategory: subcategory.id });
      expect(result.ok, subcategory.id).toBe(true);
      if (!result.ok) continue;
      expect(result.config.benchmarkKey).toBe(subcategory.id);
      expect(result.config.industry?.id).toBe('automotive');
    }
  });

  it('accepts every currency in the registry and no others', () => {
    for (const currency of CURRENCY_DEFINITIONS) {
      const result = resolveConfiguration({ ...base, currency: currency.code.toLowerCase() });
      expect(result.ok, currency.code).toBe(true);
      if (result.ok) expect(result.config.currency).toBe(currency.code);
    }
  });
});

/* ───────────── the configuration survives the whole request ───────────── */

type Case = { market: Market; platform: Platform; industry: string | null; subcategory?: string; currency: string | null };

const MATRIX: Case[] = [
  { market: 'pakistan', platform: 'google_ads', industry: 'restaurants-food', currency: 'PKR' },
  { market: 'pakistan', platform: 'google_ads', industry: 'finance-insurance', currency: null },
  { market: 'pakistan', platform: 'meta_ads', industry: 'restaurants-food', currency: 'PKR' },
  { market: 'global_us', platform: 'google_ads', industry: 'restaurants-food', currency: 'USD' },
  { market: 'global_us', platform: 'google_ads', industry: 'finance-insurance', currency: 'USD' },
  { market: 'global_us', platform: 'meta_ads', industry: 'dental', currency: 'USD' },
  { market: 'global_us', platform: 'google_ads', industry: 'automotive', subcategory: 'automotive-for-sale', currency: 'USD' },
  { market: 'global_us', platform: 'google_ads', industry: 'automotive', subcategory: 'automotive-repair-service-parts', currency: 'USD' },
  { market: 'global_us', platform: 'google_ads', industry: null, currency: null },
];

describe('what the user chose is what the report is about', () => {
  it.each(MATRIX)('preserves %j end to end', (testCase) => {
    const resolved = resolveConfiguration({
      platform: testCase.platform,
      market: testCase.market,
      industry: testCase.industry,
      subcategory: testCase.subcategory,
      currency: testCase.currency,
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;

    const report = buildAuditReport({ csv: FIXTURE.toString('utf8'), config: resolved.config });

    expect(report.context.market).toBe(testCase.market);
    expect(report.context.platform).toBe(testCase.platform);
    expect(report.context.industry).toBe(testCase.industry);
    expect(report.context.currency).toBe(testCase.currency);
    expect(report.context.benchmarkKey).toBe(
      testCase.subcategory ?? testCase.industry ?? null,
    );

    // The report must not name a market or industry nobody selected.
    const wrongMarket = MARKETS.find((market) => market !== testCase.market)!;
    const wrongLabel = MARKET_DEFINITIONS.find((entry) => entry.id === wrongMarket)!.label;
    expect(JSON.stringify(report.context)).not.toContain(wrongLabel);
  });

  it.each(MATRIX.filter((entry) => entry.market === 'pakistan'))(
    'gives %j no benchmark and no borrowed source',
    (testCase) => {
      const resolved = resolveConfiguration({
        platform: testCase.platform,
        market: testCase.market,
        industry: testCase.industry,
        currency: testCase.currency,
      });
      if (!resolved.ok) throw new Error('fixture rejected');
      const report = buildAuditReport({ csv: FIXTURE.toString('utf8'), config: resolved.config });

      for (const comparison of report.benchmarks) expect(comparison.available).toBe(false);
      expect(JSON.stringify(report.benchmarks)).not.toMatch(/wordstream|localiq|adbenchly/i);
      for (const category of report.grade.categories) expect(category.basis).not.toBe('benchmark');
    },
  );

  it('never answers one platform with another platform’s data', () => {
    for (const platform of PLATFORMS) {
      const other = PLATFORMS.find((entry) => entry !== platform)!;
      const resolved = resolveConfiguration({ platform, market: 'global_us', industry: 'dental', currency: 'USD' });
      if (!resolved.ok) throw new Error('fixture rejected');
      const report = buildAuditReport({ csv: FIXTURE.toString('utf8'), config: resolved.config });

      for (const comparison of report.benchmarks) {
        if (!comparison.available) continue;
        const source = BENCHMARK_RECORDS.find(
          (record) => record.metric === comparison.metric && record.platform === other,
        );
        // The matched number must not be one only the other platform holds.
        if (source) expect(comparison.benchmark, `${platform}/${comparison.metric}`).not.toBe(source.value);
      }
    }
  });
});

/* ───────────── the registry the browser receives ───────────── */

describe('GET /api/v1/config serves the same registry the server uses', () => {
  it('lists every industry, with subcategories, and no second taxonomy', async () => {
    const response = await request(app).get('/api/v1/config');
    expect(response.status).toBe(200);

    const ids = response.body.industries.map((industry: { id: string }) => industry.id).sort();
    expect(ids).toEqual(INDUSTRY_DEFINITIONS.map((industry) => industry.id).sort());

    const automotive = response.body.industries.find((industry: { id: string }) => industry.id === 'automotive');
    expect(automotive.subcategories).toHaveLength(2);
  });

  it('states Pakistan’s coverage and the reason, so the form can say so before an upload', async () => {
    const response = await request(app).get('/api/v1/config');
    const pakistan = response.body.markets.find((market: { id: string }) => market.id === 'pakistan');
    expect(pakistan.coverage).toBe('none');
    expect(pakistan.unavailableReason).toMatch(/modeled|measured/i);
  });

  it('answers availability before a file is uploaded', async () => {
    const pakistan = await request(app)
      .get('/api/v1/config/availability')
      .query({ market: 'pakistan', platform: 'google_ads', industry: 'restaurants-food' });
    expect(pakistan.status).toBe(200);
    expect(pakistan.body.availableMetrics).toEqual([]);

    const us = await request(app)
      .get('/api/v1/config/availability')
      .query({ market: 'global_us', platform: 'google_ads', industry: 'restaurants-food' });
    expect(us.body.availableMetrics.length).toBeGreaterThan(0);

    const automotive = await request(app)
      .get('/api/v1/config/availability')
      .query({ market: 'global_us', platform: 'google_ads', industry: 'automotive' });
    expect(automotive.body.requiresSubcategory).toBe(true);
    expect(automotive.body.subcategories).toHaveLength(2);
  });
});

/* ───────────── regressions found by the invariant suite ───────────── */

describe('defects the golden/invariant suite exposed', () => {
  /**
   * Floating-point addition is not associative, and `sumField` accumulated in
   * row order. The same three campaigns summed to 29576.780000000002 in one
   * order and 29576.78 in another, putting the leader's share of spend either
   * side of the concentration threshold — so reordering the rows of one file
   * added a finding. That contradicted the reproducibility the analysis stamp
   * promises.
   */
  it('sums money identically regardless of row order', () => {
    const costs = ['14788.39', '6754.83', '8033.56'];
    const header = 'Campaign,Impressions,Clicks,Cost,Conversions,Conv. value';
    const row = (name: string, cost: string) => `${name},40000,1000,${cost},20,4000.00`;

    const totals = new Set<number>();
    const shares = new Set<number>();
    for (const order of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]) {
      const csv = [header, ...order.map((index) => row(`C${index}`, costs[index]!))].join('\n');
      const report = buildAuditReport({ csv, config: resolveConfigOrThrow() });
      const cost = report.analysis.summary.cost!;
      totals.add(cost);
      shares.add(14788.39 / cost);
    }

    expect([...totals]).toEqual([29576.78]);
    expect([...shares]).toEqual([0.5]);
  });

  /**
   * A day-segmented export puts one campaign on many rows. The warning
   * iterated ROWS, so a campaign that served half a million impressions was
   * reported as having none because one of its days was zero — while
   * detection's own rule, which groups first, said nothing. Two layers of one
   * report disagreeing about the same fact.
   */
  it('judges zero impressions per campaign, not per row', () => {
    const csv = [
      'Day,Campaign,Impressions,Clicks,Cost',
      '2026-11-01,Brand,250000,5000,1200.00',
      '2026-11-02,Brand,0,0,0.00',
      '2026-11-03,Brand,250000,5200,1250.00',
      '2026-11-01,Dormant,0,0,0.00',
    ].join('\n');

    const report = buildAuditReport({ csv, config: resolveConfigOrThrow() });
    const warning = report.dataWarnings.find((entry) => entry.code === 'zero_impression_campaigns');

    expect(warning?.affectedCampaigns ?? []).not.toContain('Brand');
    expect(warning?.affectedCampaigns ?? []).toContain('Dormant');
  });

  /**
   * Three layers answered "does this export have conversion data?" three
   * different ways. With the column present and every cell blank, the
   * limitations said no column was found, a warning said conversions were
   * present without values, and MISSING_CONVERSION_TRACKING — the one finding
   * that fits an empty tracking column — did not fire.
   */
  it('agrees across layers when a conversions column is present but empty', () => {
    const csv = [
      'Campaign,Impressions,Clicks,Cost,Conversions',
      'Brand,50000,2000,900.00,',
      'Generic,30000,800,500.00,',
    ].join('\n');

    const report = buildAuditReport({ csv, config: resolveConfigOrThrow() });

    // The column IS there. Saying it was not sends someone to re-export a
    // file that already has it.
    const limitations = report.analysis.limitations.join(' ');
    expect(limitations).toMatch(/present but every row is empty/i);
    expect(limitations).not.toMatch(/No conversions column was found/i);

    // And the finding that actually fits this file now fires.
    expect(report.findings.map((finding) => finding.code)).toContain('MISSING_CONVERSION_TRACKING');
  });
});

function resolveConfigOrThrow(): ResolvedConfiguration {
  const result = resolveConfiguration({
    platform: 'google_ads',
    market: 'global_us',
    industry: 'dental',
    currency: 'USD',
  });
  if (!result.ok) throw new Error('fixture rejected');
  return result.config;
}
