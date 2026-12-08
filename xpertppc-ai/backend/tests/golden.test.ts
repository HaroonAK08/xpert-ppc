/**
 * GOLDEN DATASETS — spec §11.H
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE DATA IS SYNTHETIC
 * ──────────────────────────────────────────────────────────────────────────
 * Every CSV under `tests/fixtures/` was written by hand. None of it is real
 * industry research, a real account, or an observation about any market.
 * `tests/fixtures/README.md` carries the same label and a row per file; the
 * last test in this file fails if that label is ever removed.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * EVERY EXPECTATION BELOW WAS CALCULATED BY HAND
 * ──────────────────────────────────────────────────────────────────────────
 * The arithmetic is written out beside each literal, e.g.
 *
 *     // CTR = 16,000 / 400,000 x 100 = 4.0000% -> 4.00
 *
 * Nothing here was copied from what the implementation returned. A snapshot
 * would freeze today's bugs as tomorrow's truth: the regression fixture in
 * `audit-report.test.ts` exists precisely because an account CTR of 2.90%
 * (a mean of campaign percentages) and 3.22% (clicks over impressions) were
 * both shipped, and either one could have been snapshotted as correct.
 *
 * If a literal here and the implementation disagree, the literal is the claim
 * and the implementation is the suspect. Do not "fix" a test by copying the
 * number the code produced.
 *
 * Every configuration is built through `resolveConfiguration`, so no fixture
 * can assert against a configuration the product would have rejected.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAuditReport, type AuditReport } from '../src/engines/audit-report';
import { resolveConfiguration, type ConfigurationInput, type ResolvedConfiguration } from '../src/config';
import type { BenchmarkComparison, GradeCategory, MetricKey } from '../src/contracts/audit';

/* ================================================================== *
 * Harness
 * ================================================================== */

const FIXTURE_DIR = join(__dirname, 'fixtures');

function fixture(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), 'utf8');
}

/**
 * The real resolver, every time. A fixture configuration that the product
 * would reject must not be assertable here — that is how a test comes to
 * prove the behaviour of a configuration no user can ever produce.
 */
function configFor(input: ConfigurationInput): ResolvedConfiguration {
  const result = resolveConfiguration(input);
  if (!result.ok) {
    throw new Error(`fixture configuration rejected by resolveConfiguration: ${JSON.stringify(result.issues)}`);
  }
  return result.config;
}

function analyse(file: string, input: ConfigurationInput): AuditReport {
  return buildAuditReport({ csv: fixture(file), reference: file, config: configFor(input) });
}

function comparison(report: AuditReport, metric: MetricKey): BenchmarkComparison {
  const found = report.benchmarks.find((entry) => entry.metric === metric);
  if (!found) throw new Error(`no comparison was emitted for ${metric}; one entry per metric is the contract`);
  return found;
}

function availableComparison(report: AuditReport, metric: MetricKey) {
  const found = comparison(report, metric);
  if (!found.available) {
    throw new Error(`${metric} came back unavailable (${found.reason}); this fixture expects a comparison`);
  }
  return found;
}

function unavailableComparison(report: AuditReport, metric: MetricKey) {
  const found = comparison(report, metric);
  if (found.available) {
    throw new Error(`${metric} came back available (benchmark ${found.benchmark}); this fixture expects none`);
  }
  return found;
}

function categoryScore(report: AuditReport, category: GradeCategory): number | null {
  const found = report.grade.categories.find((entry) => entry.category === category);
  if (!found) throw new Error(`the grade carried no ${category} category`);
  return found.score;
}

function findingCodes(report: AuditReport): string[] {
  return report.findings.map((entry) => entry.code);
}

function warningCodes(report: AuditReport): string[] {
  return report.dataWarnings.map((entry) => entry.code);
}

/** Full double precision: a hand-calculated ratio must match to the bit, not to 2dp. */
function expectClose(actual: number | null, expected: number): void {
  expect(actual).not.toBeNull();
  expect(actual as number).toBeCloseTo(expected, 10);
}

/**
 * Metrics the shipped dataset carries NO record for, on any market, platform
 * or industry. Asserted per fixture rather than assumed, because "no CPM
 * benchmark exists" is a fact about the dataset that a future edition may
 * change — and when it does, every fixture should say so loudly.
 */
const METRICS_WITH_NO_RECORDS: MetricKey[] = ['cpm', 'roas'];

/* ================================================================== *
 * 1. Google Search account, clean data
 * ------------------------------------------------------------------
 * The broadest false-positive guard in the suite. Every campaign sits
 * inside every internal cutoff, so a healthy account must produce an
 * EMPTY findings list and an EMPTY data-warning list. Any rule that
 * starts firing here is firing on an account with nothing wrong.
 * ================================================================== */

describe('golden 01 — Google Search, clean account', () => {
  const file = '01-google-search-clean.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'b2b-services',
    currency: 'USD',
    campaignType: 'search',
    reportingPeriod: '1 January 2026 to 31 January 2026',
  };

  it('totals every column exactly', () => {
    const report = analyse(file, config);
    const summary = report.analysis.summary;

    expect(summary.campaigns).toBe(3);
    // 120,000 + 200,000 + 80,000 = 400,000
    expect(summary.impressions).toBe(400000);
    // 6,000 + 8,000 + 2,000 = 16,000
    expect(summary.clicks).toBe(16000);
    // 6,200.00 + 7,000.00 + 2,800.00 = 16,000.00
    expect(summary.cost).toBeCloseTo(16000, 10);
    // 300 + 240 + 60 = 600
    expect(summary.conversions).toBe(600);
    // 18,000 + 12,000 + 6,000 = 36,000
    expect(summary.conversionValue).toBeCloseTo(36000, 10);

    expect(report.ingestion.rowsSeen).toBe(3);
    expect(report.ingestion.rowsAccepted).toBe(3);
    expect(report.ingestion.rowsDroppedAsTotals).toBe(0);
  });

  it('derives every rate from the totals, not from a mean of campaign rates', () => {
    const summary = analyse(file, config).analysis.summary;

    // CTR = 16,000 / 400,000 x 100 = 4.0000%
    // (the mean of 5.00%, 4.00% and 2.50% would be 3.8333% — a different number)
    expectClose(summary.ctr, 4);
    // CPC = 16,000.00 / 16,000 = 1.00
    expectClose(summary.averageCpc, 1);
    // CPM = 16,000.00 / 400,000 x 1,000 = 40.00
    expectClose(summary.cpm, 40);
    // Conversion rate = 600 / 16,000 x 100 = 3.7500%
    expectClose(summary.conversionRate, 3.75);
    // CPA = 16,000.00 / 600 = 26.666666666666668
    expectClose(summary.cpa, 16000 / 600);
    // ROAS = 36,000.00 / 16,000.00 = 2.25
    expectClose(summary.roas, 2.25);
  });

  it('compares the four metrics the dataset carries and declines the two it does not', () => {
    const report = analyse(file, config);

    // b2b-services / google_ads / global_us / search, CTR 6.10 (wordstream-google-ads-2026)
    // (4.0000 - 6.10) / 6.10 x 100 = -34.4262295081% -> -34.43
    const ctr = availableComparison(report, 'ctr');
    expect(ctr.benchmark).toBe(6.1);
    expect(ctr.differencePct).toBe(-34.43);
    expect(ctr.assessment).toBe('worse');
    expect(ctr.precision).toBe('exact');
    expect(ctr.matchedIndustry).toBe('b2b-services');
    expect(ctr.matchedCampaignType).toBe('search');

    // CPC benchmark 5.87 USD; account currency USD, so the money gate opens.
    // (1.0000 - 5.87) / 5.87 x 100 = -82.9642248722% -> -82.96 (cheaper = better)
    const cpc = availableComparison(report, 'cpc');
    expect(cpc.benchmark).toBe(5.87);
    expect(cpc.differencePct).toBe(-82.96);
    expect(cpc.assessment).toBe('better');
    expect(cpc.currency).toBe('USD');

    // Conversion rate benchmark 4.85.
    // (3.7500 - 4.85) / 4.85 x 100 = -22.6804123711% -> -22.68
    const conversionRate = availableComparison(report, 'conversionRate');
    expect(conversionRate.benchmark).toBe(4.85);
    expect(conversionRate.differencePct).toBe(-22.68);
    expect(conversionRate.assessment).toBe('worse');

    // CPA benchmark 93.69 USD.
    // (26.6666666667 - 93.69) / 93.69 x 100 = -71.5373394528% -> -71.54
    const cpa = availableComparison(report, 'cpa');
    expect(cpa.benchmark).toBe(93.69);
    expect(cpa.differencePct).toBe(-71.54);
    expect(cpa.assessment).toBe('better');

    // No source read for this dataset publishes CPM or ROAS. The comparison is
    // still EMITTED — one entry per metric — with a reason, never omitted.
    for (const metric of METRICS_WITH_NO_RECORDS) {
      const missing = unavailableComparison(report, metric);
      expect(missing.reason).toBe('no_benchmark_for_metric');
      expect(missing.actual).not.toBeNull();
    }
    expect(report.benchmarks).toHaveLength(6);
  });

  it('grades the account from the four categories the file supports plus tracking', () => {
    const grade = analyse(file, config).grade;

    // click_engagement: advantage -34.43 on the -105..0 band (0 -> 70):
    //   70 x (-34.43 + 105) / 105 = 70 x 0.6720952 = 47.0467 -> 47
    expect(categoryScore(analyse(file, config), 'click_engagement')).toBe(47);
    // conversion_performance: advantage -22.68:
    //   70 x (-22.68 + 105) / 105 = 70 x 0.7839048 = 54.8733 -> 55
    expect(categoryScore(analyse(file, config), 'conversion_performance')).toBe(55);
    // cost_efficiency: CPA advantage +71.54, past the +60 cap -> 100
    expect(categoryScore(analyse(file, config), 'cost_efficiency')).toBe(100);
    // spend_distribution: largest share 7,000 / 16,000 = 43.75%, below the 50%
    //   deduction start -> 100
    expect(categoryScore(analyse(file, config), 'spend_distribution')).toBe(100);
    // tracking_coverage: conversions AND conversion value present -> 2 columns -> 100
    expect(categoryScore(analyse(file, config), 'tracking_coverage')).toBe(100);

    // All five categories scored, so coverage is the full weight.
    expect(grade.coverage).toBe(1);
    // (47x25 + 55x30 + 100x20 + 100x10 + 100x15) / 100
    //   = (1175 + 1650 + 2000 + 1000 + 1500) / 100 = 7325 / 100 = 73.25 -> 73
    expect(grade.score).toBe(73);
    expect(grade.letter).toBe('C');
  });

  it('finds nothing wrong and warns about nothing — the false-positive guard', () => {
    const report = analyse(file, config);

    // Every campaign CTR sits above half the rest-of-account CTR, every CPA
    // below 2x it, every CPC below 2x it, every conversion rate above half it,
    // and the largest campaign holds 43.75% of spend. There is nothing here.
    expect(findingCodes(report)).toEqual([]);
    // Nothing is missing from the file and the uploader stated the period.
    expect(warningCodes(report)).toEqual([]);
    expect(report.recommendations).toEqual([]);
    expect(report.reportingPeriod.source).toBe('user');
    expect(report.context.currencySource).toBe('user');
  });
});

/* ================================================================== *
 * 2. Google account spanning multiple campaign types
 * ------------------------------------------------------------------
 * A real Google Ads download: two preamble lines above the header,
 * quoted thousands separators, and a `Total: account` row.
 *
 * GUARDS THE SHIPPED DOUBLING BUG. `/^total$/i` matched the bare word
 * and nothing else, so `Total: account` survived as a campaign and
 * doubled every headline figure — 2,320,000 impressions read as
 * 4,640,000, and the phantom row then held 50% of spend and tripped
 * the concentration rule on every account.
 * ================================================================== */

describe('golden 02 — Google account spanning five campaign types', () => {
  const file = '02-google-multi-campaign-type.csv';
  // No campaign type is stated: the account spans five of them, so claiming
  // one would be a fact the uploader never supplied.
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'ecommerce',
    currency: 'USD',
  };

  it('drops the totals row and the preamble, and says it did both', () => {
    const report = analyse(file, config);

    expect(report.ingestion.rowsSeen).toBe(6);
    expect(report.ingestion.rowsAccepted).toBe(5);
    expect(report.ingestion.rowsDroppedAsTotals).toBe(1);
    expect(report.ingestion.droppedTotalsRows).toEqual(['Total: account']);
    expect(report.ingestion.preamble).toEqual([
      'Campaign report (Jan 1, 2026-Jan 31, 2026)',
      'All campaigns',
    ]);
    // Both the preamble skip and the totals drop reach the user. They used to
    // be computed and thrown away.
    expect(warningCodes(report)).toEqual(['totals_row_dropped', 'totals_row_dropped']);

    // The date range comes out of the preamble, which is where an unmodified
    // Google download puts it.
    expect(report.reportingPeriod.start).toBe('2026-01-01');
    expect(report.reportingPeriod.end).toBe('2026-01-31');
    expect(report.reportingPeriod.source).toBe('csv');
  });

  it('totals the five campaigns and not the summary row', () => {
    const summary = analyse(file, config).analysis.summary;

    expect(summary.campaigns).toBe(5);
    // 120,000 + 400,000 + 1,000,000 + 500,000 + 300,000 = 2,320,000
    // (the totals row also says 2,320,000; counting it would give 4,640,000)
    expect(summary.impressions).toBe(2320000);
    // 6,000 + 8,000 + 2,000 + 1,000 + 3,000 = 20,000
    expect(summary.clicks).toBe(20000);
    // 6,000 + 4,000 + 1,000 + 500 + 3,000 = 14,500
    expect(summary.cost).toBeCloseTo(14500, 10);
    // 300 + 200 + 40 + 10 + 150 = 700
    expect(summary.conversions).toBe(700);
    // 18,000 + 24,000 + 2,400 + 600 + 15,000 = 60,000
    expect(summary.conversionValue).toBeCloseTo(60000, 10);

    // CTR = 20,000 / 2,320,000 x 100 = 0.8620689655%
    expectClose(summary.ctr, (20000 / 2320000) * 100);
    // CPC = 14,500 / 20,000 = 0.725
    expectClose(summary.averageCpc, 0.725);
    // CPM = 14,500 / 2,320,000 x 1,000 = 6.25
    expectClose(summary.cpm, 6.25);
    // Conversion rate = 700 / 20,000 x 100 = 3.5000%
    expectClose(summary.conversionRate, 3.5);
    // CPA = 14,500 / 700 = 20.714285714285715
    expectClose(summary.cpa, 14500 / 700);
    // ROAS = 60,000 / 14,500 = 4.137931034482759
    expectClose(summary.roas, 60000 / 14500);
  });

  it('matches at the industry tier because no campaign type was stated', () => {
    const report = analyse(file, config);

    // The query carries no campaign type, so the `exact` tier is SKIPPED —
    // not relaxed. The industry tier is tested and found, so the industry is
    // honoured and the record's own campaign type is reported alongside it.
    const ctr = availableComparison(report, 'ctr');
    expect(ctr.precision).toBe('industry');
    expect(ctr.matchedIndustry).toBe('ecommerce');
    expect(ctr.matchedCampaignType).toBe('search');
    // (0.8620689655 - 8.28) / 8.28 x 100 = -89.5885390640% -> -89.59
    expect(ctr.benchmark).toBe(8.28);
    expect(ctr.differencePct).toBe(-89.59);
    expect(ctr.assessment).toBe('worse');

    // (0.7250 - 4.14) / 4.14 x 100 = -82.4879227053% -> -82.49
    expect(availableComparison(report, 'cpc').differencePct).toBe(-82.49);
    // (3.5000 - 4.01) / 4.01 x 100 = -12.7182044887% -> -12.72 (outside the
    // +/-10 in-line band, so `worse` rather than `in_line`)
    const conversionRate = availableComparison(report, 'conversionRate');
    expect(conversionRate.differencePct).toBe(-12.72);
    expect(conversionRate.assessment).toBe('worse');
    // (20.7142857143 - 49.4) / 49.4 x 100 = -58.0682475419% -> -58.07
    expect(availableComparison(report, 'cpa').differencePct).toBe(-58.07);
  });

  it('flags the display and video campaigns against the rest of the account', () => {
    const report = analyse(file, config);

    // Display CTR = 2,000 / 1,000,000 = 0.2000%; rest of account
    //   = 18,000 / 1,320,000 = 1.3636%, half of which is 0.6818% -> below -> flagged
    // Video CTR  = 1,000 / 500,000 = 0.2000%; rest of account
    //   = 19,000 / 1,820,000 = 1.0440%, half of which is 0.5220% -> below -> flagged
    // Shopping CTR = 2.0000% against a 0.6250% rest-of-account: NOT flagged.
    // Video conversion rate = 10 / 1,000 = 1.0000%; rest = 690 / 19,000
    //   = 3.6316%, half of which is 1.8158% -> below -> flagged
    // Video CPA = 500 / 10 = 50.00; rest = 14,000 / 690 = 20.29, 2x = 40.58
    //   -> above -> flagged
    // The video campaign's high CPA is the same conversion-efficiency problem
    // as its low conversion rate, so it rides along as a supporting signal
    // instead of being reported twice.
    expect(findingCodes(report)).toEqual([
      'LOW_CTR_VS_ACCOUNT',
      'LOW_CTR_VS_ACCOUNT',
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
    ]);
    const grouped = report.findings.find((f) => f.code === 'LOW_CONVERSION_RATE_VS_ACCOUNT')!;
    expect((grouped.supportingSignals ?? []).map((s) => s.code)).toContain('HIGH_CPA_VS_ACCOUNT');
    expect(report.findings[0]?.affectedCampaigns).toEqual(['Display — Remarketing']);
    expect(report.findings[1]?.affectedCampaigns).toEqual(['Video — YouTube awareness']);

    // The largest campaign holds 6,000 / 14,500 = 41.38% of spend, under the
    // 50% threshold. Before the totals row was dropped, the phantom
    // "Total: account" campaign held exactly 50% and this always fired.
    expect(findingCodes(report)).not.toContain('SPEND_CONCENTRATION');
  });

  it('grades it', () => {
    const grade = analyse(file, config).grade;

    // click_engagement:        70 x (-89.59 + 105) / 105 = 10.2733 -> 10
    // conversion_performance:  70 x (-12.72 + 105) / 105 = 61.5200 -> 62
    // cost_efficiency:         70 + 30 x (58.07 / 60)    = 99.0350 -> 99
    // spend_distribution:      41.38% of spend, under 50%            -> 100
    // tracking_coverage:       two outcome columns                   -> 100
    // (10x25 + 62x30 + 99x20 + 100x10 + 100x15) / 100 = 6590 / 100 = 65.9 -> 66
    expect(grade.coverage).toBe(1);
    expect(grade.score).toBe(66);
    expect(grade.letter).toBe('D');
  });
});

/* ================================================================== *
 * 3. Meta awareness account
 * ------------------------------------------------------------------
 * Impressions, reach and frequency, no conversions column at all.
 * Frequency is an AVERAGE and must never be summed; reach is carried
 * and never confused with impressions.
 * ================================================================== */

describe('golden 03 — Meta awareness account with no conversions column', () => {
  const file = '03-meta-awareness.csv';
  const config: ConfigurationInput = {
    platform: 'meta_ads',
    market: 'global_us',
    industry: 'b2b-services',
    currency: 'USD',
  };

  it('reads Meta header spellings and leaves conversions absent, not zero', () => {
    const report = analyse(file, config);
    const summary = report.analysis.summary;

    expect(report.ingestion.columnsRecognized).toEqual(
      expect.arrayContaining(['campaign', 'impressions', 'clicks', 'cost', 'reach', 'frequency']),
    );
    expect(report.ingestion.columnsMissing).toEqual(
      expect.arrayContaining(['conversions', 'conversionValue']),
    );

    // 1,200,000 + 800,000 = 2,000,000
    expect(summary.impressions).toBe(2000000);
    // Link clicks: 6,000 + 2,000 = 8,000
    expect(summary.clicks).toBe(8000);
    // Amount spent (USD): 3,000.00 + 2,100.00 = 5,100.00
    expect(summary.cost).toBeCloseTo(5100, 10);
    // ABSENT, not zero. A missing column must never read as a measurement of 0.
    expect(summary.conversions).toBeNull();
    expect(summary.conversionValue).toBeNull();
    expect(summary.conversionRate).toBeNull();
    expect(summary.cpa).toBeNull();
    expect(summary.roas).toBeNull();
    // Reach (400,000 + 320,000 = 720,000) is NOT impressions and frequency
    // (3.00 and 2.50) is an average that must never be added into anything.
    expect(summary.impressions).not.toBe(720000);
  });

  it('derives only the rates the file supports', () => {
    const summary = analyse(file, config).analysis.summary;

    // CTR = 8,000 / 2,000,000 x 100 = 0.4000%
    expectClose(summary.ctr, 0.4);
    // CPC = 5,100.00 / 8,000 = 0.6375
    expectClose(summary.averageCpc, 0.6375);
    // CPM = 5,100.00 / 2,000,000 x 1,000 = 2.55
    expectClose(summary.cpm, 2.55);
  });

  it('compares what it can and reports `metric_unavailable` — never 0 — for the rest', () => {
    const report = analyse(file, config);

    // b2b-services / meta_ads / social, CTR 1.64 (localiq-facebook-ads-2026-traffic)
    // (0.4000 - 1.64) / 1.64 x 100 = -75.6097560976% -> -75.61
    const ctr = availableComparison(report, 'ctr');
    expect(ctr.benchmark).toBe(1.64);
    expect(ctr.differencePct).toBe(-75.61);
    expect(ctr.precision).toBe('exact');
    expect(ctr.matchedCampaignType).toBe('social');

    // CPC benchmark 0.70 USD.
    // (0.6375 - 0.70) / 0.70 x 100 = -8.9285714286% -> -8.93
    // |-8.93| <= 10, so this is `in_line`, not `better`.
    const cpc = availableComparison(report, 'cpc');
    expect(cpc.differencePct).toBe(-8.93);
    expect(cpc.assessment).toBe('in_line');

    for (const metric of ['conversionRate', 'cpa', 'roas'] as MetricKey[]) {
      const missing = unavailableComparison(report, metric);
      expect(missing.reason).toBe('metric_unavailable');
      // The null travels into the comparison as a null.
      expect(missing.actual).toBeNull();
    }
    expect(unavailableComparison(report, 'cpm').reason).toBe('no_benchmark_for_metric');
  });

  it('reports the missing column, the concentration, and an outlier CPC it cannot judge', () => {
    const report = analyse(file, config);

    // No conversions column -> MISSING_CONVERSION_TRACKING (high).
    // MISSING_CONVERSION_VALUE must NOT also fire: there is no conversions
    // column for a value column to be missing from.
    //
    // Brand awareness holds 3,000 / 5,100 = 58.82% of spend. There is no
    // conversion data, so the performance check returns `unknown` — which is
    // NOT "fine" — and the finding stands at its declared severity.
    //
    // Reach CPC = 2,100 / 2,000 = 1.05 against a rest-of-account 3,000 / 6,000
    // = 0.50; 2x that is 1.00, and 1.05 > 1.00. With no conversion data the
    // file cannot show whether the dearer clicks were worth more, so it files
    // at `info`, not `low`.
    expect(findingCodes(report)).toEqual([
      'MISSING_CONVERSION_TRACKING',
      'SPEND_CONCENTRATION',
      'HIGH_CPC_VS_ACCOUNT',
    ]);
    expect(findingCodes(report)).not.toContain('MISSING_CONVERSION_VALUE');
    expect(report.findings.map((entry) => entry.severity)).toEqual(['high', 'medium', 'info']);

    // Reach — Cold audience CTR = 2,000 / 800,000 = 0.2500%; the rest of the
    // account runs at 6,000 / 1,200,000 = 0.5000% and half of that is exactly
    // 0.2500%. The rule is `below` the cutoff, so sitting ON it is not flagged.
    expect(findingCodes(report)).not.toContain('LOW_CTR_VS_ACCOUNT');

    expect(warningCodes(report)).toEqual(['missing_conversions']);
    // Read out of the file's own Reporting starts / Reporting ends columns.
    expect(report.reportingPeriod.start).toBe('2026-02-01');
    expect(report.reportingPeriod.end).toBe('2026-02-28');
  });

  it('withholds the conversion category rather than scoring it zero', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-75.61 + 105) / 105 = 19.5933 -> 20
    expect(categoryScore(report, 'click_engagement')).toBe(20);
    // conversion_performance: no conversions column -> null, weight removed
    expect(categoryScore(report, 'conversion_performance')).toBeNull();
    // cost_efficiency: no CPA benchmark, falls back to CPC, which is in_line
    //   -> advantage 0 -> the parity score, 70
    expect(categoryScore(report, 'cost_efficiency')).toBe(70);
    // spend_distribution: 58.8235% on the 50..100 band (100 -> 20):
    //   100 - 80 x (58.8235 - 50) / 50 = 100 - 14.1176 = 85.8824 -> 86
    expect(categoryScore(report, 'spend_distribution')).toBe(86);
    // tracking_coverage: no outcome columns -> 0. The one documented place
    //   where absence IS the measurement.
    expect(categoryScore(report, 'tracking_coverage')).toBe(0);

    // Scored weight 25 + 20 + 10 + 15 = 70 of 100.
    expect(report.grade.coverage).toBe(0.7);
    // (20x25 + 70x20 + 86x10 + 0x15) / 70 = 2760 / 70 = 39.4286 -> 39
    expect(report.grade.score).toBe(39);
    expect(report.grade.letter).toBe('F');
  });
});

/* ================================================================== *
 * 4. Meta conversion account
 * ------------------------------------------------------------------
 * `Results` and `Purchases conversion value` are Meta's spellings for
 * the canonical conversions / conversionValue fields.
 *
 * GUARDS THE AUTOMOTIVE BUG on a different industry: Meta carries no
 * ecommerce conversion-rate or CPA record, the cascade relaxes to the
 * cross-industry `other` record, and the policy REFUSES it because an
 * industry was named.
 * ================================================================== */

describe('golden 04 — Meta conversion account', () => {
  const file = '04-meta-conversion.csv';
  const config: ConfigurationInput = {
    platform: 'meta_ads',
    market: 'global_us',
    industry: 'ecommerce',
    currency: 'USD',
  };

  it('maps Results and purchase value onto the canonical fields', () => {
    const summary = analyse(file, config).analysis.summary;

    // 1,000,000 + 200,000 = 1,200,000
    expect(summary.impressions).toBe(1200000);
    // 20,000 + 10,000 = 30,000
    expect(summary.clicks).toBe(30000);
    // 8,000.00 + 4,000.00 = 12,000.00
    expect(summary.cost).toBeCloseTo(12000, 10);
    // Results: 400 + 600 = 1,000
    expect(summary.conversions).toBe(1000);
    // Purchases conversion value: 32,000 + 48,000 = 80,000
    expect(summary.conversionValue).toBeCloseTo(80000, 10);

    // CTR = 30,000 / 1,200,000 x 100 = 2.5000%
    expectClose(summary.ctr, 2.5);
    // CPC = 12,000 / 30,000 = 0.40
    expectClose(summary.averageCpc, 0.4);
    // CPM = 12,000 / 1,200,000 x 1,000 = 10.00
    expectClose(summary.cpm, 10);
    // Conversion rate = 1,000 / 30,000 x 100 = 3.3333333333%
    expectClose(summary.conversionRate, (1000 / 30000) * 100);
    // CPA = 12,000 / 1,000 = 12.00
    expectClose(summary.cpa, 12);
    // ROAS = 80,000 / 12,000 = 6.666666666666667
    expectClose(summary.roas, 80000 / 12000);
  });

  it('refuses a cross-industry figure for a caller who named an industry', () => {
    const report = analyse(file, config);

    // ecommerce / meta_ads / social carries CTR and CPC and nothing else.
    // (2.5000 - 1.88) / 1.88 x 100 = 32.9787234043% -> 32.98 (higher is better)
    const ctr = availableComparison(report, 'ctr');
    expect(ctr.benchmark).toBe(1.88);
    expect(ctr.differencePct).toBe(32.98);
    expect(ctr.assessment).toBe('better');
    expect(ctr.matchedIndustry).toBe('ecommerce');

    // (0.4000 - 0.59) / 0.59 x 100 = -32.2033898305% -> -32.20 (cheaper = better)
    const cpc = availableComparison(report, 'cpc');
    expect(cpc.differencePct).toBe(-32.20);
    expect(cpc.assessment).toBe('better');

    // THE POLICY. Meta's conversion-rate and CPA records exist only for
    // automotive-for-sale and `other`. The cascade finds `other` at
    // campaign_type precision — a real record describing EVERY vertical except
    // the one that was asked for — and it is refused rather than printed under
    // an "E-commerce" heading.
    for (const metric of ['conversionRate', 'cpa'] as MetricKey[]) {
      const refused = unavailableComparison(report, metric);
      expect(refused.reason).toBe('no_benchmark_for_industry');
      expect(refused.detail).toBe('industry_relaxation_refused');
      // The user's own number is still carried; only the comparison is withheld.
      expect(refused.actual).not.toBeNull();
    }

    // A genuine 6.67x return, and still no ROAS benchmark anywhere in the
    // dataset. "No benchmark" is a correct answer.
    expect(unavailableComparison(report, 'roas').reason).toBe('no_benchmark_for_metric');
  });

  it('reports the prospecting campaign once per distinct problem, not once per symptom', () => {
    const report = analyse(file, config);

    // Prospecting holds 8,000 / 12,000 = 66.67% of spend and returns 4.00x
    //   against the rest of the account's 12.00x -> `worse` -> flagged.
    // Prospecting CTR = 20,000 / 1,000,000 = 2.0000%; rest = 10,000 / 200,000
    //   = 5.0000%, half of which is 2.5000% -> below -> flagged.
    // Prospecting conversion rate = 400 / 20,000 = 2.0000%; rest = 600 / 10,000
    //   = 6.0000%, half of which is 3.0000% -> below -> flagged.
    // Prospecting CPA = 8,000 / 400 = 20.00; rest = 4,000 / 600 = 6.67,
    //   2x = 13.33 -> above -> flagged.
    // High CPA is the SAME conversion-efficiency problem as the low conversion
    // rate, on the same campaign, against the same comparison basis — so it is
    // now carried as a supporting signal rather than reported as a fourth
    // separate finding. Low CTR stays separate: it describes the ad, not what
    // happens after the click.
    expect(findingCodes(report)).toEqual([
      'SPEND_CONCENTRATION',
      'LOW_CTR_VS_ACCOUNT',
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
    ]);
    for (const found of report.findings) {
      expect(found.affectedCampaigns).toEqual(['Prospecting — Broad']);
    }

    // The evidence must survive the grouping — that is the whole point.
    const conversion = report.findings.find((f) => f.code === 'LOW_CONVERSION_RATE_VS_ACCOUNT')!;
    const cpaSignal = (conversion.supportingSignals ?? []).find((s) => s.code === 'HIGH_CPA_VS_ACCOUNT');
    expect(cpaSignal, 'high CPA evidence was dropped instead of retained').toBeDefined();
    expect(cpaSignal!.observedValue).toBeCloseTo(20.0, 2); // 8,000 / 400
    expect(cpaSignal!.comparisonValue).toBeCloseTo(6.67, 2); // 4,000 / 600
    expect(cpaSignal!.evidence.length).toBeGreaterThan(0);
    expect(conversion.supersedes ?? []).toContain(cpaSignal!.ruleId);
    // Both campaigns pay 0.40 per click. Nothing to flag.
    expect(findingCodes(report)).not.toContain('HIGH_CPC_VS_ACCOUNT');
    expect(warningCodes(report)).toEqual([]);
  });

  it('grades it', () => {
    const report = analyse(file, config);

    // click_engagement:       70 + 30 x (32.98 / 60) = 86.4900 -> 86
    expect(categoryScore(report, 'click_engagement')).toBe(86);
    // conversion_performance: no verified conversion-rate benchmark, so the
    //   account is compared against itself: no campaign spent money and
    //   recorded zero conversions, so 0% of spend converted nothing -> 100
    expect(categoryScore(report, 'conversion_performance')).toBe(100);
    // cost_efficiency:        CPC advantage +32.20 -> 70 + 30 x (32.20/60) = 86.10 -> 86
    expect(categoryScore(report, 'cost_efficiency')).toBe(86);
    // spend_distribution:     66.6667% -> 100 - 80 x (16.6667 / 50) = 73.3333 -> 73
    expect(categoryScore(report, 'spend_distribution')).toBe(73);
    // tracking_coverage:      two outcome columns -> 100
    expect(categoryScore(report, 'tracking_coverage')).toBe(100);

    expect(report.grade.coverage).toBe(1);
    // (86x25 + 100x30 + 86x20 + 73x10 + 100x15) / 100 = 9100 / 100 = 91
    expect(report.grade.score).toBe(91);
    expect(report.grade.letter).toBe('A');
  });
});

/* ================================================================== *
 * 5. Restaurant / food business
 * ------------------------------------------------------------------
 * Concentration at EXACTLY the 50% threshold. The rule is "at or
 * above", and a boundary that is never tested is a boundary that can
 * be moved by accident.
 * ================================================================== */

describe('golden 05 — restaurant / food business', () => {
  const file = '05-restaurant-food.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'restaurants-food',
    currency: 'USD',
    campaignType: 'search',
  };

  it('totals and derives', () => {
    const summary = analyse(file, config).analysis.summary;

    // 200,000 + 300,000 + 50,000 = 550,000
    expect(summary.impressions).toBe(550000);
    // 10,000 + 9,000 + 1,000 = 20,000
    expect(summary.clicks).toBe(20000);
    // 5,000 + 6,000 + 1,000 = 12,000
    expect(summary.cost).toBeCloseTo(12000, 10);
    // 800 + 450 + 50 = 1,300
    expect(summary.conversions).toBe(1300);
    // 16,000 + 9,000 + 2,500 = 27,500
    expect(summary.conversionValue).toBeCloseTo(27500, 10);

    // CTR = 20,000 / 550,000 x 100 = 3.6363636364%
    expectClose(summary.ctr, (20000 / 550000) * 100);
    // CPC = 12,000 / 20,000 = 0.60
    expectClose(summary.averageCpc, 0.6);
    // CPM = 12,000 / 550,000 x 1,000 = 21.8181818182
    expectClose(summary.cpm, (12000 / 550000) * 1000);
    // Conversion rate = 1,300 / 20,000 x 100 = 6.5000%
    expectClose(summary.conversionRate, 6.5);
    // CPA = 12,000 / 1,300 = 9.230769230769231
    expectClose(summary.cpa, 12000 / 1300);
    // ROAS = 27,500 / 12,000 = 2.2916666666666665
    expectClose(summary.roas, 27500 / 12000);
  });

  it('compares against the restaurants-food record', () => {
    const report = analyse(file, config);

    // (3.6363636364 - 6.83) / 6.83 x 100 = -46.7589511522% -> -46.76
    expect(availableComparison(report, 'ctr').benchmark).toBe(6.83);
    expect(availableComparison(report, 'ctr').differencePct).toBe(-46.76);
    // (0.6000 - 2.05) / 2.05 x 100 = -70.7317073170% -> -70.73
    expect(availableComparison(report, 'cpc').differencePct).toBe(-70.73);
    // (6.5000 - 8.05) / 8.05 x 100 = -19.2546583850% -> -19.25
    expect(availableComparison(report, 'conversionRate').differencePct).toBe(-19.25);
    // (9.2307692308 - 30.57) / 30.57 x 100 = -69.8044840341% -> -69.80
    expect(availableComparison(report, 'cpa').differencePct).toBe(-69.80);
    expect(availableComparison(report, 'ctr').matchedIndustry).toBe('restaurants-food');
  });

  it('fires the concentration rule exactly ON the threshold', () => {
    const report = analyse(file, config);

    // Delivery — Generic: 6,000 / 12,000 = 0.5000, exactly the 0.5 threshold.
    // The test is `< threshold -> skip`, so landing on it IS flagged, and it
    // returns 1.50x against the rest of the account's 3.08x so the
    // "concentration can be fine" escape hatch does not apply.
    //
    // Catering — Lead form CPA = 1,000 / 50 = 20.00; rest = 11,000 / 1,250
    //   = 8.80, 2x = 17.60 -> above -> flagged.
    expect(findingCodes(report)).toEqual(['SPEND_CONCENTRATION', 'HIGH_CPA_VS_ACCOUNT']);
    expect(report.findings[0]?.title).toContain('50.00%');
    expect(report.findings[0]?.affectedCampaigns).toEqual(['Delivery — Generic']);
    expect(report.findings[1]?.affectedCampaigns).toEqual(['Catering — Lead form']);

    // Catering CTR = 1,000 / 50,000 = 2.0000%; rest = 19,000 / 500,000
    // = 3.8000%, half of which is 1.9000%. 2.00 >= 1.90, so it is not flagged.
    expect(findingCodes(report)).not.toContain('LOW_CTR_VS_ACCOUNT');
    expect(warningCodes(report)).toEqual(['reporting_period_unknown']);
  });

  it('grades it', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-46.76 + 105) / 105 = 38.8267 -> 39
    // conversion_performance: 70 x (-19.25 + 105) / 105 = 57.1667 -> 57
    // cost_efficiency:        CPA advantage +69.80, past +60            -> 100
    // spend_distribution:     50.00% sits in the FLAT first band        -> 100
    // tracking_coverage:                                                -> 100
    expect(categoryScore(report, 'click_engagement')).toBe(39);
    expect(categoryScore(report, 'conversion_performance')).toBe(57);
    expect(categoryScore(report, 'cost_efficiency')).toBe(100);
    expect(categoryScore(report, 'spend_distribution')).toBe(100);
    expect(categoryScore(report, 'tracking_coverage')).toBe(100);
    // (39x25 + 57x30 + 100x20 + 100x10 + 100x15) / 100 = 7185 / 100 = 71.85 -> 72
    expect(report.grade.score).toBe(72);
    expect(report.grade.letter).toBe('C');
  });
});

/* ================================================================== *
 * 6. Automotive SALES
 * ------------------------------------------------------------------
 * Two guards at once:
 *   - the `automotive-for-sale` record is used, never the parent and
 *     never the cross-industry figure;
 *   - a campaign holding 56% of spend that RETURNS MORE than the rest
 *     of the account is not a finding. "Do not automatically classify
 *     concentrated spend as bad performance."
 * ================================================================== */

describe('golden 06 — automotive SALES (dealership)', () => {
  const file = '06-automotive-sales.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'automotive',
    subcategory: 'automotive-for-sale',
    currency: 'USD',
    campaignType: 'search',
  };

  it('refuses the parent industry without a subcategory', () => {
    // A dealership's cost per acquisition and a workshop's are not the same
    // quantity, so `automotive` addresses no record of its own. The resolver
    // REJECTS rather than guessing — this is the configuration gate, checked
    // here because the fixture above depends on it holding.
    const rejected = resolveConfiguration({
      platform: 'google_ads',
      market: 'global_us',
      industry: 'automotive',
      currency: 'USD',
    });
    expect(rejected.ok).toBe(false);
    if (rejected.ok) throw new Error('unreachable');
    expect(rejected.issues.map((issue) => issue.code)).toContain('subcategory_required');
  });

  it('totals and derives', () => {
    const summary = analyse(file, config).analysis.summary;

    // 150,000 + 100,000 + 50,000 = 300,000
    expect(summary.impressions).toBe(300000);
    // 4,500 + 3,000 + 2,500 = 10,000
    expect(summary.clicks).toBe(10000);
    // 9,000 + 5,000 + 2,000 = 16,000
    expect(summary.cost).toBeCloseTo(16000, 10);
    // 45 + 40 + 15 = 100
    expect(summary.conversions).toBe(100);
    // 1,000,000 + 600,000 + 150,000 = 1,750,000
    expect(summary.conversionValue).toBeCloseTo(1750000, 10);

    // CTR = 10,000 / 300,000 x 100 = 3.3333333333%
    expectClose(summary.ctr, (10000 / 300000) * 100);
    // CPC = 16,000 / 10,000 = 1.60
    expectClose(summary.averageCpc, 1.6);
    // CPM = 16,000 / 300,000 x 1,000 = 53.3333333333
    expectClose(summary.cpm, (16000 / 300000) * 1000);
    // Conversion rate = 100 / 10,000 x 100 = 1.0000%
    expectClose(summary.conversionRate, 1);
    // CPA = 16,000 / 100 = 160.00
    expectClose(summary.cpa, 160);
    // ROAS = 1,750,000 / 16,000 = 109.375
    expectClose(summary.roas, 109.375);
  });

  it('uses the vehicle-sales record and nothing broader', () => {
    const report = analyse(file, config);

    const ctr = availableComparison(report, 'ctr');
    // THE AUTOMOTIVE GATE. 8.28 is the automotive-for-sale figure. 6.64 is the
    // cross-industry `other` figure that was once printed under this heading.
    expect(ctr.matchedIndustry).toBe('automotive-for-sale');
    expect(ctr.benchmark).toBe(8.28);
    expect(ctr.benchmark).not.toBe(6.64);
    expect(ctr.precision).toBe('exact');
    // (3.3333333333 - 8.28) / 8.28 x 100 = -59.7423510471% -> -59.74
    expect(ctr.differencePct).toBe(-59.74);

    // (1.6000 - 2.27) / 2.27 x 100 = -29.5154185022% -> -29.52
    expect(availableComparison(report, 'cpc').differencePct).toBe(-29.52);
    // (1.0000 - 6.01) / 6.01 x 100 = -83.3610648918% -> -83.36
    expect(availableComparison(report, 'conversionRate').differencePct).toBe(-83.36);
    // (160.0000 - 44.26) / 44.26 x 100 = 261.5002259376% -> 261.50
    // Above a cost benchmark is WORSE: direction comes from the registry, not
    // from the sign.
    const cpa = availableComparison(report, 'cpa');
    expect(cpa.differencePct).toBe(261.50);
    expect(cpa.assessment).toBe('worse');
  });

  it('does not flag concentrated spend that is earning its share', () => {
    const report = analyse(file, config);

    // New Vehicles — Models holds 9,000 / 16,000 = 56.25% of spend, over the
    // 50% threshold. Its return on ad spend is 1,000,000 / 9,000 = 111.11x
    // against the rest of the account's 750,000 / 7,000 = 107.14x, so the file
    // shows the concentration working and there is nothing to report.
    //
    // Its CPC of 2.00 is also under 2x the rest-of-account 1.27, and every
    // campaign sits inside every other cutoff.
    expect(findingCodes(report)).toEqual([]);
    expect(warningCodes(report)).toEqual(['reporting_period_unknown']);
  });

  it('grades it — and the grade is NOT value-aware, which the scope note bounds', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-59.74 + 105) / 105 = 30.1733 -> 30
    // conversion_performance: 70 x (-83.36 + 105) / 105 = 14.4267 -> 14
    // cost_efficiency:        advantage -261.50, clamped to the -105 floor -> 0
    // spend_distribution:     56.25% -> 100 - 80 x (6.25 / 50) = 90
    // tracking_coverage:                                                -> 100
    expect(categoryScore(report, 'click_engagement')).toBe(30);
    expect(categoryScore(report, 'conversion_performance')).toBe(14);
    expect(categoryScore(report, 'cost_efficiency')).toBe(0);
    expect(categoryScore(report, 'spend_distribution')).toBe(90);
    expect(categoryScore(report, 'tracking_coverage')).toBe(100);
    // (30x25 + 14x30 + 0x20 + 90x10 + 100x15) / 100 = 3570 / 100 = 35.7 -> 36
    expect(report.grade.score).toBe(36);
    expect(report.grade.letter).toBe('F');

    // Worth stating plainly: this account returns 109.375x and grades F,
    // because cost_efficiency scores CPA against a lead-cost benchmark and
    // nothing in the grade is weighted by what a conversion is worth. The
    // DETECTION layer does apply that test (see fixture 13); the GRADE does
    // not. The report's own ROAS is the number that says otherwise.
    expect(report.analysis.summary.roas).toBeGreaterThan(100);
  });
});

/* ================================================================== *
 * 7. Automotive REPAIR
 * ------------------------------------------------------------------
 * The other half of the subcategory split, on the same taxonomy entry.
 * If the two fixtures ever resolve to the same record, the split has
 * silently collapsed.
 * ================================================================== */

describe('golden 07 — automotive REPAIR (workshop)', () => {
  const file = '07-automotive-repair.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'automotive',
    subcategory: 'automotive-repair-service-parts',
    currency: 'USD',
    campaignType: 'search',
  };

  it('totals and derives', () => {
    const summary = analyse(file, config).analysis.summary;

    // 80,000 + 60,000 + 60,000 = 200,000
    expect(summary.impressions).toBe(200000);
    // 4,000 + 3,000 + 3,000 = 10,000
    expect(summary.clicks).toBe(10000);
    // 2,000 + 2,500 + 1,500 = 6,000
    expect(summary.cost).toBeCloseTo(6000, 10);
    // 400 + 250 + 150 = 800
    expect(summary.conversions).toBe(800);
    // 24,000 + 20,000 + 9,000 = 53,000
    expect(summary.conversionValue).toBeCloseTo(53000, 10);

    // CTR = 10,000 / 200,000 x 100 = 5.0000%
    expectClose(summary.ctr, 5);
    // CPC = 6,000 / 10,000 = 0.60
    expectClose(summary.averageCpc, 0.6);
    // CPM = 6,000 / 200,000 x 1,000 = 30.00
    expectClose(summary.cpm, 30);
    // Conversion rate = 800 / 10,000 x 100 = 8.0000%
    expectClose(summary.conversionRate, 8);
    // CPA = 6,000 / 800 = 7.50
    expectClose(summary.cpa, 7.5);
    // ROAS = 53,000 / 6,000 = 8.833333333333334
    expectClose(summary.roas, 53000 / 6000);
  });

  it('resolves to the repair record — a different number from the sales record', () => {
    const report = analyse(file, config);
    const ctr = availableComparison(report, 'ctr');

    expect(ctr.matchedIndustry).toBe('automotive-repair-service-parts');
    // 5.56 is repair. 8.28 is vehicle sales. 6.64 is every vertical averaged.
    expect(ctr.benchmark).toBe(5.56);
    expect(ctr.benchmark).not.toBe(8.28);
    expect(ctr.benchmark).not.toBe(6.64);
    // (5.0000 - 5.56) / 5.56 x 100 = -10.0719424460% -> -10.07
    // Just OUTSIDE the +/-10 in-line band, so `worse` by 0.07 of a point.
    expect(ctr.differencePct).toBe(-10.07);
    expect(ctr.assessment).toBe('worse');

    // (0.6000 - 4.35) / 4.35 x 100 = -86.2068965517% -> -86.21
    expect(availableComparison(report, 'cpc').differencePct).toBe(-86.21);
    // (8.0000 - 15.51) / 15.51 x 100 = -48.4203739523% -> -48.42
    expect(availableComparison(report, 'conversionRate').differencePct).toBe(-48.42);
    // (7.5000 - 29.96) / 29.96 x 100 = -74.9666221629% -> -74.97
    expect(availableComparison(report, 'cpa').differencePct).toBe(-74.97);
    // Repair CPA benchmark is 29.96; sales is 44.26. Averaging the two would
    // hand half of automotive the other half's economics.
    expect(availableComparison(report, 'cpa').benchmark).toBe(29.96);
  });

  it('finds nothing — a tidy workshop account', () => {
    const report = analyse(file, config);

    // Every campaign CTR is exactly 5.00%. Largest spend share is
    // 2,500 / 6,000 = 41.67%. CPAs 5.00 / 10.00 / 10.00 against
    // rest-of-account 6.36 / 6.92 / ... — none above 2x.
    expect(findingCodes(report)).toEqual([]);
  });

  it('grades it', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-10.07 + 105) / 105 = 63.2867 -> 63
    // conversion_performance: 70 x (-48.42 + 105) / 105 = 37.7200 -> 38
    // cost_efficiency:        advantage +74.97, past +60             -> 100
    // spend_distribution:     41.67%, under 50%                      -> 100
    // tracking_coverage:                                             -> 100
    expect(categoryScore(report, 'click_engagement')).toBe(63);
    expect(categoryScore(report, 'conversion_performance')).toBe(38);
    expect(categoryScore(report, 'cost_efficiency')).toBe(100);
    expect(categoryScore(report, 'spend_distribution')).toBe(100);
    // (63x25 + 38x30 + 100x20 + 100x10 + 100x15) / 100 = 7215 / 100 = 72.15 -> 72
    expect(report.grade.score).toBe(72);
    expect(report.grade.letter).toBe('C');
  });
});

/* ================================================================== *
 * 8. E-commerce
 * ------------------------------------------------------------------
 * Shopping campaigns against a dataset that only files Search records.
 * The cascade relaxes CAMPAIGN TYPE (allowed, and reported) while
 * keeping INDUSTRY (never relaxed once named).
 * ================================================================== */

describe('golden 08 — e-commerce, Shopping campaign type', () => {
  const file = '08-ecommerce.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'ecommerce',
    currency: 'USD',
    campaignType: 'shopping',
  };

  it('totals and derives', () => {
    const summary = analyse(file, config).analysis.summary;

    // 1,000,000 + 400,000 + 600,000 = 2,000,000
    expect(summary.impressions).toBe(2000000);
    // 25,000 + 12,000 + 3,000 = 40,000
    expect(summary.clicks).toBe(40000);
    // 10,000 + 6,000 + 2,000 = 18,000
    expect(summary.cost).toBeCloseTo(18000, 10);
    // 500 + 360 + 40 = 900
    expect(summary.conversions).toBe(900);
    // 50,000 + 43,200 + 4,000 = 97,200
    expect(summary.conversionValue).toBeCloseTo(97200, 10);

    // CTR = 40,000 / 2,000,000 x 100 = 2.0000%
    expectClose(summary.ctr, 2);
    // CPC = 18,000 / 40,000 = 0.45
    expectClose(summary.averageCpc, 0.45);
    // CPM = 18,000 / 2,000,000 x 1,000 = 9.00
    expectClose(summary.cpm, 9);
    // Conversion rate = 900 / 40,000 x 100 = 2.2500%
    expectClose(summary.conversionRate, 2.25);
    // CPA = 18,000 / 900 = 20.00
    expectClose(summary.cpa, 20);
    // ROAS = 97,200 / 18,000 = 5.40
    expectClose(summary.roas, 5.4);
  });

  it('relaxes campaign type but never the industry', () => {
    const report = analyse(file, config);

    // The dataset holds no `shopping` record, so the `exact` tier misses and
    // the `industry` tier answers. Industry is still tested and found, which
    // is why this relaxation is allowed where fixture 04's was not.
    const ctr = availableComparison(report, 'ctr');
    expect(ctr.precision).toBe('industry');
    expect(ctr.matchedIndustry).toBe('ecommerce');
    // The record's own campaign type is reported, so a UI cannot label a
    // Search figure as a Shopping one.
    expect(ctr.matchedCampaignType).toBe('search');
    // (2.0000 - 8.28) / 8.28 x 100 = -75.8454106280% -> -75.85
    expect(ctr.differencePct).toBe(-75.85);

    // (0.4500 - 4.14) / 4.14 x 100 = -89.1304347826% -> -89.13
    expect(availableComparison(report, 'cpc').differencePct).toBe(-89.13);
    // (2.2500 - 4.01) / 4.01 x 100 = -43.8902743142% -> -43.89
    expect(availableComparison(report, 'conversionRate').differencePct).toBe(-43.89);
    // (20.0000 - 49.4) / 49.4 x 100 = -59.5141700405% -> -59.51
    expect(availableComparison(report, 'cpa').differencePct).toBe(-59.51);

    // A real, well-defined 5.40x return and no ROAS benchmark to put beside it.
    expect(report.analysis.summary.roas).toBeCloseTo(5.4, 10);
    expect(unavailableComparison(report, 'roas').reason).toBe('no_benchmark_for_metric');
  });

  it('flags the dominant shopping campaign and the remarketing campaign', () => {
    const report = analyse(file, config);

    // Shopping — All Products holds 10,000 / 18,000 = 55.56% of spend and
    //   returns 5.00x against the rest of the account's 5.90x -> flagged.
    // Dynamic Remarketing CTR = 3,000 / 600,000 = 0.5000%; rest
    //   = 37,000 / 1,400,000 = 2.6429%, half of which is 1.3214% -> flagged.
    // Dynamic Remarketing CPA = 2,000 / 40 = 50.00; rest = 16,000 / 860
    //   = 18.60, 2x = 37.21 -> flagged.
    expect(findingCodes(report)).toEqual([
      'SPEND_CONCENTRATION',
      'LOW_CTR_VS_ACCOUNT',
      'HIGH_CPA_VS_ACCOUNT',
    ]);
    // Its conversion rate of 1.3333% is above half the rest-of-account
    // 2.3243%, so no conversion-rate finding piles on.
    expect(findingCodes(report)).not.toContain('LOW_CONVERSION_RATE_VS_ACCOUNT');
  });

  it('grades it', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-75.85 + 105) / 105 = 19.4333 -> 19
    // conversion_performance: 70 x (-43.89 + 105) / 105 = 40.7400 -> 41
    // cost_efficiency:        70 + 30 x (59.51 / 60)    = 99.7550 -> 100
    // spend_distribution:     55.5556% -> 100 - 80 x (5.5556 / 50) = 91.1111 -> 91
    // tracking_coverage:                                           -> 100
    expect(categoryScore(report, 'click_engagement')).toBe(19);
    expect(categoryScore(report, 'conversion_performance')).toBe(41);
    expect(categoryScore(report, 'cost_efficiency')).toBe(100);
    expect(categoryScore(report, 'spend_distribution')).toBe(91);
    // (19x25 + 41x30 + 100x20 + 91x10 + 100x15) / 100 = 6115 / 100 = 61.15 -> 61
    expect(report.grade.score).toBe(61);
    expect(report.grade.letter).toBe('D');
  });
});

/* ================================================================== *
 * 9. Lead generation
 * ------------------------------------------------------------------
 * Conversions tracked, no conversion VALUE column. ROAS must stay
 * null and must never be reported as 0 or as 0.00x.
 *
 * Also: two internal comparisons land EXACTLY on their cutoff and
 * must not fire. `>=` and `>` are one keystroke apart.
 * ================================================================== */

describe('golden 09 — lead generation, no conversion value column', () => {
  const file = '09-lead-generation.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'b2b-services',
    currency: 'USD',
    campaignType: 'search',
  };

  it('keeps ROAS null rather than inventing a zero', () => {
    const report = analyse(file, config);
    const summary = report.analysis.summary;

    // 60,000 + 90,000 + 30,000 = 180,000
    expect(summary.impressions).toBe(180000);
    // 3,000 + 2,000 + 1,000 = 6,000
    expect(summary.clicks).toBe(6000);
    // 6,000 + 5,000 + 4,000 = 15,000
    expect(summary.cost).toBeCloseTo(15000, 10);
    // 120 + 50 + 10 = 180
    expect(summary.conversions).toBe(180);
    // There is no value column at all.
    expect(summary.conversionValue).toBeNull();
    expect(summary.roas).toBeNull();
    expect(summary.roas).not.toBe(0);
    // Every per-campaign ROAS is null too, not 0.
    for (const campaign of report.analysis.campaigns) {
      expect(campaign.conversionValue).toBeNull();
      expect(campaign.roas).toBeNull();
    }

    // CTR = 6,000 / 180,000 x 100 = 3.3333333333%
    expectClose(summary.ctr, (6000 / 180000) * 100);
    // CPC = 15,000 / 6,000 = 2.50
    expectClose(summary.averageCpc, 2.5);
    // CPM = 15,000 / 180,000 x 1,000 = 83.3333333333
    expectClose(summary.cpm, (15000 / 180000) * 1000);
    // Conversion rate = 180 / 6,000 x 100 = 3.0000%
    expectClose(summary.conversionRate, 3);
    // CPA = 15,000 / 180 = 83.33333333333333
    expectClose(summary.cpa, 15000 / 180);
  });

  it('compares the four it can; ROAS is `metric_unavailable`, not a zero comparison', () => {
    const report = analyse(file, config);

    // (3.3333333333 - 6.10) / 6.10 x 100 = -45.3551912568% -> -45.36
    expect(availableComparison(report, 'ctr').differencePct).toBe(-45.36);
    // (2.5000 - 5.87) / 5.87 x 100 = -57.4105621806% -> -57.41
    expect(availableComparison(report, 'cpc').differencePct).toBe(-57.41);
    // (3.0000 - 4.85) / 4.85 x 100 = -38.1443298969% -> -38.14
    expect(availableComparison(report, 'conversionRate').differencePct).toBe(-38.14);
    // (83.3333333333 - 93.69) / 93.69 x 100 = -11.0541857900% -> -11.05
    // Outside the +/-10 band by 1.05, so `better` rather than `in_line`.
    const cpa = availableComparison(report, 'cpa');
    expect(cpa.differencePct).toBe(-11.05);
    expect(cpa.assessment).toBe('better');

    const roas = unavailableComparison(report, 'roas');
    expect(roas.reason).toBe('metric_unavailable');
    expect(roas.actual).toBeNull();
  });

  it('reports the missing value column and the two genuinely weak campaigns', () => {
    const report = analyse(file, config);

    // MISSING_CONVERSION_VALUE fires because conversions ARE tracked — the gap
    // is the value, which is a reporting gap, not a performance problem.
    // Competitor conversion rate = 10 / 1,000 = 1.0000%; rest = 170 / 5,000
    //   = 3.4000%, half of which is 1.7000% -> below -> flagged.
    // Competitor CPA = 4,000 / 10 = 400.00; rest = 11,000 / 170 = 64.71,
    //   2x = 129.41 -> above -> flagged.
    // Competitor's high CPA now travels with its low conversion rate as one
    // conversion-efficiency finding. A lead-gen account with no value column
    // still gets the CPA numbers — just not as a second headline.
    expect(findingCodes(report)).toEqual([
      'MISSING_CONVERSION_VALUE',
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
    ]);
    const weak = report.findings.find((f) => f.code === 'LOW_CONVERSION_RATE_VS_ACCOUNT')!;
    const cpa = (weak.supportingSignals ?? []).find((s) => s.code === 'HIGH_CPA_VS_ACCOUNT');
    expect(cpa, 'CPA evidence was lost in grouping').toBeDefined();
    expect(cpa!.observedValue).toBeCloseTo(400.0, 2); // 4,000 / 10

    // THE BOUNDARY CASES, both of which must stay silent:
    //   Services — Phrase CTR = 2,000 / 90,000 = 2.2222%; the rest of the
    //   account is 4,000 / 90,000 = 4.4444% and half of that is 2.2222%.
    //   Exactly equal, and the rule flags only what is BELOW the cutoff.
    expect(findingCodes(report)).not.toContain('LOW_CTR_VS_ACCOUNT');
    //   Competitor CPC = 4,000 / 1,000 = 4.00 against a rest-of-account
    //   11,000 / 5,000 = 2.20; 2x that is 4.40, and 4.00 is under it.
    expect(findingCodes(report)).not.toContain('HIGH_CPC_VS_ACCOUNT');

    expect(warningCodes(report)).toEqual(['missing_conversion_value', 'reporting_period_unknown']);
  });

  it('scores tracking coverage at the one-column tier', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-45.36 + 105) / 105 = 39.7600 -> 40
    // conversion_performance: 70 x (-38.14 + 105) / 105 = 44.5733 -> 45
    // cost_efficiency:        70 + 30 x (11.05 / 60)    = 75.5250 -> 76
    // spend_distribution:     6,000 / 15,000 = 40%, under 50%      -> 100
    // tracking_coverage:      conversions yes, value no -> 1 column -> 60
    expect(categoryScore(report, 'click_engagement')).toBe(40);
    expect(categoryScore(report, 'conversion_performance')).toBe(45);
    expect(categoryScore(report, 'cost_efficiency')).toBe(76);
    expect(categoryScore(report, 'spend_distribution')).toBe(100);
    expect(categoryScore(report, 'tracking_coverage')).toBe(60);
    // (40x25 + 45x30 + 76x20 + 100x10 + 60x15) / 100 = 5770 / 100 = 57.7 -> 58
    expect(report.grade.score).toBe(58);
    expect(report.grade.letter).toBe('F');
  });
});

/* ================================================================== *
 * 10. No conversions column, and NO INDUSTRY SELECTED
 * ------------------------------------------------------------------
 * The honest half of the asymmetric relaxation policy. Nobody has been
 * told this figure is industry-specific, no heading claims it is, and
 * `precision: platform_market` plus `matchedIndustry: other` says
 * exactly what it is. An all-verticals figure offered as an
 * all-verticals figure is honest.
 * ================================================================== */

describe('golden 10 — missing conversion data, no industry selected', () => {
  const file = '10-missing-conversions.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    currency: 'USD',
  };

  it('carries the no-industry notice rather than rejecting the upload', () => {
    const report = analyse(file, config);

    // Not supplied is a SUPPORTED state; supplied-but-wrong is an error.
    expect(report.configurationNotices.map((notice) => notice.code)).toEqual(['industry_not_selected']);
    expect(report.context.industry).toBeNull();
    expect(report.context.benchmarkKey).toBeNull();
  });

  it('totals the two columns it has and nulls everything downstream of the rest', () => {
    const summary = analyse(file, config).analysis.summary;

    // 50,000 + 150,000 = 200,000
    expect(summary.impressions).toBe(200000);
    // 2,500 + 2,500 = 5,000
    expect(summary.clicks).toBe(5000);
    // 1,000 + 3,000 = 4,000
    expect(summary.cost).toBeCloseTo(4000, 10);
    expect(summary.conversions).toBeNull();
    expect(summary.conversionValue).toBeNull();
    expect(summary.conversionRate).toBeNull();
    expect(summary.cpa).toBeNull();
    expect(summary.roas).toBeNull();

    // CTR = 5,000 / 200,000 x 100 = 2.5000%
    expectClose(summary.ctr, 2.5);
    // CPC = 4,000 / 5,000 = 0.80
    expectClose(summary.averageCpc, 0.8);
    // CPM = 4,000 / 200,000 x 1,000 = 20.00
    expectClose(summary.cpm, 20);
  });

  it('answers with the cross-industry record, labelled as such', () => {
    const report = analyse(file, config);

    // No industry and no campaign type, so tiers 1-3 are SKIPPED (not relaxed)
    // and the platform_market tier answers with the cross-industry record.
    const ctr = availableComparison(report, 'ctr');
    expect(ctr.precision).toBe('platform_market');
    expect(ctr.matchedIndustry).toBe('other');
    expect(ctr.benchmark).toBe(6.64);
    // (2.5000 - 6.64) / 6.64 x 100 = -62.3493975904% -> -62.35
    expect(ctr.differencePct).toBe(-62.35);

    const cpc = availableComparison(report, 'cpc');
    expect(cpc.matchedIndustry).toBe('other');
    expect(cpc.benchmark).toBe(5.42);
    // (0.8000 - 5.42) / 5.42 x 100 = -85.2398523985% -> -85.24
    expect(cpc.differencePct).toBe(-85.24);

    for (const metric of ['conversionRate', 'cpa', 'roas'] as MetricKey[]) {
      expect(unavailableComparison(report, metric).reason).toBe('metric_unavailable');
    }
  });

  it('reports the missing column, the concentration it cannot judge, and the weak campaign', () => {
    const report = analyse(file, config);

    // Generic holds 3,000 / 4,000 = 75% of spend with no conversion data to
    //   judge it by -> `unknown` -> reported at the declared severity.
    // Generic CTR = 2,500 / 150,000 = 1.6667%; rest = 2,500 / 50,000
    //   = 5.0000%, half of which is 2.5000% -> below -> flagged.
    // Generic CPC = 3,000 / 2,500 = 1.20 against a rest-of-account 0.40;
    //   2x = 0.80 -> above -> flagged, but at `info`, because with no
    //   conversion data the file cannot show the dearer clicks were waste.
    expect(findingCodes(report)).toEqual([
      'MISSING_CONVERSION_TRACKING',
      'SPEND_CONCENTRATION',
      'LOW_CTR_VS_ACCOUNT',
      'HIGH_CPC_VS_ACCOUNT',
    ]);
    expect(report.findings.map((entry) => entry.severity)).toEqual(['high', 'medium', 'medium', 'info']);

    expect(warningCodes(report)).toEqual([
      'missing_conversions',
      'no_industry_selected',
      'reporting_period_unknown',
    ]);
  });

  it('grades it on 70% coverage', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-62.35 + 105) / 105 = 28.4333 -> 28
    // conversion_performance: no conversions column             -> null
    // cost_efficiency:        CPC advantage +85.24, past +60    -> 100
    // spend_distribution:     75% -> 100 - 80 x (25 / 50) = 60
    // tracking_coverage:      no outcome columns                -> 0
    expect(categoryScore(report, 'click_engagement')).toBe(28);
    expect(categoryScore(report, 'conversion_performance')).toBeNull();
    expect(categoryScore(report, 'cost_efficiency')).toBe(100);
    expect(categoryScore(report, 'spend_distribution')).toBe(60);
    expect(categoryScore(report, 'tracking_coverage')).toBe(0);
    // Scored weight 25 + 20 + 10 + 15 = 70 of 100
    expect(report.grade.coverage).toBe(0.7);
    // (28x25 + 100x20 + 60x10 + 0x15) / 70 = 3300 / 70 = 47.1429 -> 47
    expect(report.grade.score).toBe(47);
    expect(report.grade.letter).toBe('F');
  });
});

/* ================================================================== *
 * 11. Conversions column present, zero conversions everywhere
 * ------------------------------------------------------------------
 * The other side of fixture 10. A recorded 0 IS a measurement: it is
 * benchmarked, it fires the spend-with-no-conversions rule, and it
 * makes CPA undefined — null, not 0 and not Infinity.
 * ================================================================== */

describe('golden 11 — conversions column present, every value zero', () => {
  const file = '11-zero-conversions.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'restaurants-food',
    currency: 'USD',
    campaignType: 'search',
  };

  it('keeps a measured zero as zero and an undefined ratio as null', () => {
    const summary = analyse(file, config).analysis.summary;

    // 120,000 + 80,000 + 50,000 = 250,000
    expect(summary.impressions).toBe(250000);
    // 3,000 + 2,000 + 1,000 = 6,000
    expect(summary.clicks).toBe(6000);
    // 3,000 + 2,000 + 1,000 = 6,000
    expect(summary.cost).toBeCloseTo(6000, 10);
    // 0 + 0 + 0 = 0. A MEASUREMENT of zero, not an absence.
    expect(summary.conversions).toBe(0);
    expect(summary.conversions).not.toBeNull();

    // CTR = 6,000 / 250,000 x 100 = 2.4000%
    expectClose(summary.ctr, 2.4);
    // CPC = 6,000 / 6,000 = 1.00
    expectClose(summary.averageCpc, 1);
    // CPM = 6,000 / 250,000 x 1,000 = 24.00
    expectClose(summary.cpm, 24);
    // Conversion rate = 0 / 6,000 x 100 = 0.0000% — a real zero
    expectClose(summary.conversionRate, 0);
    // CPA = 6,000 / 0 -> UNDEFINED. Zero conversions does not make the cost
    // per conversion zero, and it does not make it infinite.
    expect(summary.cpa).toBeNull();
    // No value column at all.
    expect(summary.roas).toBeNull();
  });

  it('benchmarks the measured zero instead of withholding it', () => {
    const report = analyse(file, config);

    // (2.4000 - 6.83) / 6.83 x 100 = -64.8609077599% -> -64.86
    expect(availableComparison(report, 'ctr').differencePct).toBe(-64.86);
    // (1.0000 - 2.05) / 2.05 x 100 = -51.2195121951% -> -51.22
    expect(availableComparison(report, 'cpc').differencePct).toBe(-51.22);
    // (0.0000 - 8.05) / 8.05 x 100 = -100.0000000000% -> -100.00
    // A zero conversion rate is comparable; a NULL one is not. That is the
    // whole distinction this fixture exists for.
    const conversionRate = availableComparison(report, 'conversionRate');
    expect(conversionRate.actual).toBe(0);
    expect(conversionRate.differencePct).toBe(-100);
    expect(conversionRate.assessment).toBe('worse');

    // CPA is undefined, so there is nothing to compare — not a zero to compare.
    expect(unavailableComparison(report, 'cpa').reason).toBe('metric_unavailable');
    expect(unavailableComparison(report, 'cpa').actual).toBeNull();
  });

  it('files one high-severity finding per spending campaign', () => {
    const report = analyse(file, config);

    // No campaign has a cost per conversion to scale by — the whole account
    // recorded nothing — so the rule falls back to share of spend (0.50 / 0.33
    // / 0.17, all above the 1% floor) and files at `high`, because an account
    // that records nothing anywhere is a tracking or performance failure
    // either way.
    //
    // MISSING_CONVERSION_VALUE fires because the conversions column exists and
    // the value column does not.
    //
    // Launch — Broad holds exactly 50% of spend; with no CPA and no ROAS the
    // performance verdict is `unknown`, so the concentration still reports.
    expect(findingCodes(report)).toEqual([
      'SPEND_NO_CONVERSIONS',
      'SPEND_NO_CONVERSIONS',
      'SPEND_NO_CONVERSIONS',
      'MISSING_CONVERSION_VALUE',
      'SPEND_CONCENTRATION',
    ]);
    expect(report.findings.slice(0, 3).map((entry) => entry.severity)).toEqual(['high', 'high', 'high']);

    // LOW_CONVERSION_RATE must NOT pile on: the rest of the account's rate is
    // 0 too, so there is no reference, and the suppression table would drop it
    // anyway as the arithmetic of a zero already reported.
    expect(findingCodes(report)).not.toContain('LOW_CONVERSION_RATE_VS_ACCOUNT');
  });

  it('grades it', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-64.86 + 105) / 105 = 26.7600 -> 27
    // conversion_performance: advantage -100 -> 70 x 5 / 105 = 3.3333 -> 3
    // cost_efficiency:        no CPA comparison; CPC advantage +51.22
    //                         -> 70 + 30 x (51.22 / 60) = 95.6100 -> 96
    // spend_distribution:     50.00%, the flat band                 -> 100
    // tracking_coverage:      conversions yes, value no             -> 60
    expect(categoryScore(report, 'click_engagement')).toBe(27);
    expect(categoryScore(report, 'conversion_performance')).toBe(3);
    expect(categoryScore(report, 'cost_efficiency')).toBe(96);
    expect(categoryScore(report, 'spend_distribution')).toBe(100);
    expect(categoryScore(report, 'tracking_coverage')).toBe(60);
    // (27x25 + 3x30 + 96x20 + 100x10 + 60x15) / 100 = 4585 / 100 = 45.85 -> 46
    expect(report.grade.score).toBe(46);
    expect(report.grade.letter).toBe('F');
  });
});

/* ================================================================== *
 * 12. Highly concentrated spend
 * ------------------------------------------------------------------
 * The mirror of fixture 06: one campaign holds 87% of spend AND
 * returns less than the rest of the account, so the finding fires.
 * ================================================================== */

describe('golden 12 — highly concentrated spend that is not earning its share', () => {
  const file = '12-concentrated-spend.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'legal-services',
    currency: 'USD',
    campaignType: 'search',
  };

  it('totals and derives', () => {
    const summary = analyse(file, config).analysis.summary;

    // 200,000 + 50,000 + 30,000 + 500,000 = 780,000
    expect(summary.impressions).toBe(780000);
    // 16,000 + 1,000 + 500 + 500 = 18,000
    expect(summary.clicks).toBe(18000);
    // 20,000 + 1,500 + 1,000 + 500 = 23,000
    expect(summary.cost).toBeCloseTo(23000, 10);
    // 400 + 30 + 20 + 10 = 460
    expect(summary.conversions).toBe(460);
    // 40,000 + 6,000 + 3,000 + 1,500 = 50,500
    expect(summary.conversionValue).toBeCloseTo(50500, 10);

    // CTR = 18,000 / 780,000 x 100 = 2.3076923077%
    expectClose(summary.ctr, (18000 / 780000) * 100);
    // CPC = 23,000 / 18,000 = 1.2777777778
    expectClose(summary.averageCpc, 23000 / 18000);
    // CPM = 23,000 / 780,000 x 1,000 = 29.4871794872
    expectClose(summary.cpm, (23000 / 780000) * 1000);
    // Conversion rate = 460 / 18,000 x 100 = 2.5555555556%
    expectClose(summary.conversionRate, (460 / 18000) * 100);
    // CPA = 23,000 / 460 = 50.00 exactly
    expectClose(summary.cpa, 50);
    // ROAS = 50,500 / 23,000 = 2.1956521739
    expectClose(summary.roas, 50500 / 23000);
  });

  it('compares against the legal-services record', () => {
    const report = analyse(file, config);

    // (2.3076923077 - 5.87) / 5.87 x 100 = -60.6866727836% -> -60.69
    expect(availableComparison(report, 'ctr').differencePct).toBe(-60.69);
    // (1.2777777778 - 9.87) / 9.87 x 100 = -87.0539232241% -> -87.05
    expect(availableComparison(report, 'cpc').differencePct).toBe(-87.05);
    // (2.5555555556 - 5.55) / 5.55 x 100 = -53.9539539549% -> -53.95
    expect(availableComparison(report, 'conversionRate').differencePct).toBe(-53.95);
    // (50.0000 - 131.63) / 131.63 x 100 = -62.0147382815% -> -62.01
    expect(availableComparison(report, 'cpa').differencePct).toBe(-62.01);
  });

  it('reports the concentration and the display campaign', () => {
    const report = analyse(file, config);

    // Brand — Exact holds 20,000 / 23,000 = 86.96% of spend and returns
    //   40,000 / 20,000 = 2.00x against the rest of the account's
    //   10,500 / 3,000 = 3.50x -> `worse` -> flagged.
    // Display Remarketing CTR = 500 / 500,000 = 0.1000%; rest
    //   = 17,500 / 280,000 = 6.2500%, half of which is 3.1250% -> flagged.
    expect(findingCodes(report)).toEqual(['SPEND_CONCENTRATION', 'LOW_CTR_VS_ACCOUNT']);
    expect(report.findings[0]?.title).toContain('86.96%');

    // Every campaign has a cost per conversion of exactly 50.00, so no
    // campaign is above 2x any other. A uniform account produces no CPA
    // finding — internal comparison cannot see an account that is uniformly
    // weak, and the findings say so in their limitations.
    expect(findingCodes(report)).not.toContain('HIGH_CPA_VS_ACCOUNT');
    expect(report.findings[1]?.limitations.join(' ')).toContain('uniformly weak');
  });

  it('grades it, with spend_distribution carrying most of the deduction', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-60.69 + 105) / 105 = 29.5400 -> 30
    // conversion_performance: 70 x (-53.95 + 105) / 105 = 34.0333 -> 34
    // cost_efficiency:        advantage +62.01, past +60          -> 100
    // spend_distribution:     86.9565% -> 100 - 80 x (36.9565 / 50) = 40.8696 -> 41
    // tracking_coverage:                                          -> 100
    expect(categoryScore(report, 'spend_distribution')).toBe(41);
    // (30x25 + 34x30 + 100x20 + 41x10 + 100x15) / 100 = 5680 / 100 = 56.8 -> 57
    expect(report.grade.score).toBe(57);
    expect(report.grade.letter).toBe('F');
  });
});

/* ================================================================== *
 * 13. Profitable account with a high CPC — THE FALSE-POSITIVE GUARD
 * ------------------------------------------------------------------
 * "Do not flag a campaign simply because its CPC is higher if the
 * campaign is producing sufficiently valuable conversions."
 *
 * High-Intent — Exact pays 4.00 a click against a rest-of-account
 * 1.00 — four times over, double the 2x cutoff — and returns 10.00x
 * against the rest of the account's 3.50x. It must NOT be flagged.
 * ================================================================== */

describe('golden 13 — profitable account with a high CPC campaign', () => {
  const file = '13-profitable-high-cpc.csv';
  const config: ConfigurationInput = {
    platform: 'google_ads',
    market: 'global_us',
    industry: 'ecommerce',
    currency: 'USD',
    campaignType: 'search',
  };

  it('totals and derives', () => {
    const summary = analyse(file, config).analysis.summary;

    // 40,000 + 200,000 + 100,000 = 340,000
    expect(summary.impressions).toBe(340000);
    // 2,000 + 8,000 + 4,000 = 14,000
    expect(summary.clicks).toBe(14000);
    // 8,000 + 8,000 + 4,000 = 20,000
    expect(summary.cost).toBeCloseTo(20000, 10);
    // 200 + 200 + 80 = 480
    expect(summary.conversions).toBe(480);
    // 80,000 + 30,000 + 12,000 = 122,000
    expect(summary.conversionValue).toBeCloseTo(122000, 10);

    // CTR = 14,000 / 340,000 x 100 = 4.1176470588%
    expectClose(summary.ctr, (14000 / 340000) * 100);
    // CPC = 20,000 / 14,000 = 1.4285714286
    expectClose(summary.averageCpc, 20000 / 14000);
    // CPM = 20,000 / 340,000 x 1,000 = 58.8235294118
    expectClose(summary.cpm, (20000 / 340000) * 1000);
    // Conversion rate = 480 / 14,000 x 100 = 3.4285714286%
    expectClose(summary.conversionRate, (480 / 14000) * 100);
    // CPA = 20,000 / 480 = 41.6666666667
    expectClose(summary.cpa, 20000 / 480);
    // ROAS = 122,000 / 20,000 = 6.10
    expectClose(summary.roas, 6.1);
  });

  it('does NOT flag the expensive campaign, because the file shows it paying off', () => {
    const report = analyse(file, config);

    // High-Intent — Exact CPC = 8,000 / 2,000 = 4.00.
    // Rest of account CPC    = 12,000 / 12,000 = 1.00; 2x that is 2.00.
    // 4.00 > 2.00, so the threshold IS crossed and the rule reaches its
    // performance check:
    //   campaign ROAS       = 80,000 / 8,000  = 10.00x
    //   rest-of-account ROAS = 42,000 / 12,000 = 3.50x
    // 10.00 >= 3.50 -> `at_least_as_good` -> no finding. A click costs what
    // the traffic is worth.
    expect(findingCodes(report)).not.toContain('HIGH_CPC_VS_ACCOUNT');

    // Nothing else fires either:
    //   spend shares 0.40 / 0.40 / 0.20 — a TIE at the top, and a tie is not
    //     concentration (two findings each claiming the other campaign
    //     dominates is one observation reported twice);
    //   CPAs 40.00 / 40.00 / 50.00 against rest-of-account 40.00 — none above 2x;
    //   Shopping — Long tail conversion rate = 80 / 4,000 = 2.0000% against a
    //     rest-of-account 400 / 10,000 = 4.0000%, half of which is EXACTLY
    //     2.0000% — on the cutoff, so not below it.
    expect(findingCodes(report)).toEqual([]);
  });

  it('still reports the account honestly against its benchmarks', () => {
    const report = analyse(file, config);

    // (4.1176470588 - 8.28) / 8.28 x 100 = -50.2699630579% -> -50.27
    expect(availableComparison(report, 'ctr').differencePct).toBe(-50.27);
    // (1.4285714286 - 4.14) / 4.14 x 100 = -65.4934437543% -> -65.49
    expect(availableComparison(report, 'cpc').differencePct).toBe(-65.49);
    // (3.4285714286 - 4.01) / 4.01 x 100 = -14.4994656234% -> -14.50
    expect(availableComparison(report, 'conversionRate').differencePct).toBe(-14.50);
    // (41.6666666667 - 49.4) / 49.4 x 100 = -15.6545209176% -> -15.65
    expect(availableComparison(report, 'cpa').differencePct).toBe(-15.65);
  });

  it('grades it', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-50.27 + 105) / 105 = 36.4867 -> 36
    // conversion_performance: 70 x (-14.50 + 105) / 105 = 60.3333 -> 60
    // cost_efficiency:        70 + 30 x (15.65 / 60)    = 77.8250 -> 78
    // spend_distribution:     largest share 40%, under 50%        -> 100
    // tracking_coverage:                                          -> 100
    expect(categoryScore(report, 'click_engagement')).toBe(36);
    expect(categoryScore(report, 'conversion_performance')).toBe(60);
    expect(categoryScore(report, 'cost_efficiency')).toBe(78);
    // (36x25 + 60x30 + 78x20 + 100x10 + 100x15) / 100 = 6760 / 100 = 67.6 -> 68
    expect(report.grade.score).toBe(68);
    expect(report.grade.letter).toBe('D');
  });
});

/* ================================================================== *
 * 14. Currency incompatible with the benchmark
 * ------------------------------------------------------------------
 * A PKR export against USD-denominated cost benchmarks. We do not
 * convert: a conversion needs a rate and a date, and inventing either
 * would be the fabrication this product exists to avoid. The numbers
 * would divide cleanly and mean nothing.
 * ================================================================== */

describe('golden 14 — PKR export against USD benchmarks', () => {
  const file = '14-currency-mismatch-pkr.csv';
  // The uploader states NO currency, so the export's own `Amount spent (PKR)`
  // suffix is adopted — and the report records that it came from the file.
  const config: ConfigurationInput = {
    platform: 'meta_ads',
    market: 'global_us',
    industry: 'restaurants-food',
  };

  it('reads the currency out of the column header and says where it came from', () => {
    const report = analyse(file, config);

    expect(report.context.currency).toBe('PKR');
    expect(report.context.currencySource).toBe('csv');
    // The uploader still said nothing, and the notice says so.
    expect(report.configurationNotices.map((notice) => notice.code)).toEqual(['currency_not_stated']);
    // But the report no longer warns that the currency is unknown, because it
    // is not unknown — it was read from the file.
    expect(warningCodes(report)).toEqual(['missing_conversion_value']);
  });

  it('reads lakh-grouped and dot-decimal numbers in the same file', () => {
    const summary = analyse(file, config).analysis.summary;

    // "12,00,000" + "8,00,000" — Indian lakh grouping, used across Pakistan.
    expect(summary.impressions).toBe(2000000);
    // "24,000" + "16,000" = 40,000
    expect(summary.clicks).toBe(40000);
    // "6,00,000.00" + "4,00,000.00" = 1,000,000.00 — lakh grouping AND a
    // decimal point in one cell.
    expect(summary.cost).toBeCloseTo(1000000, 10);
    // Results: "1,200" + "800" = 2,000
    expect(summary.conversions).toBe(2000);
    expect(summary.conversionValue).toBeNull();

    // CTR = 40,000 / 2,000,000 x 100 = 2.0000%
    expectClose(summary.ctr, 2);
    // CPC = 1,000,000 / 40,000 = 25.00 PKR
    expectClose(summary.averageCpc, 25);
    // CPM = 1,000,000 / 2,000,000 x 1,000 = 500.00 PKR
    expectClose(summary.cpm, 500);
    // Conversion rate = 2,000 / 40,000 x 100 = 5.0000%
    expectClose(summary.conversionRate, 5);
    // CPA = 1,000,000 / 2,000 = 500.00 PKR
    expectClose(summary.cpa, 500);
    expect(summary.roas).toBeNull();
  });

  it('compares the rate metric and refuses the money metric', () => {
    const report = analyse(file, config);

    // A click-through rate is a ratio of counts. It carries no currency, so a
    // PKR account compares against it exactly as a USD one would.
    // (2.0000 - 2.68) / 2.68 x 100 = -25.3731343283% -> -25.37
    const ctr = availableComparison(report, 'ctr');
    expect(ctr.benchmark).toBe(2.68);
    expect(ctr.differencePct).toBe(-25.37);
    expect(ctr.matchedIndustry).toBe('restaurants-food');

    // CPC 25.00 PKR against a 0.45 USD benchmark. 25.00 / 0.45 = 55.6, a
    // number that divides cleanly and means nothing.
    const cpc = unavailableComparison(report, 'cpc');
    expect(cpc.reason).toBe('currency_mismatch');
    // The account's own figure is still carried — only the comparison is withheld.
    expect(cpc.actual).toBeCloseTo(25, 10);

    // Meta files no restaurants-food conversion-rate or CPA record, so these
    // are refused for the industry reason BEFORE the currency gate is reached.
    // Both refusals are correct; the order is what makes the message useful.
    for (const metric of ['conversionRate', 'cpa'] as MetricKey[]) {
      const refused = unavailableComparison(report, metric);
      expect(refused.reason).toBe('no_benchmark_for_industry');
      expect(refused.detail).toBe('industry_relaxation_refused');
    }
  });

  it('refuses everything when the market itself has no data', () => {
    // Same bytes, Pakistan selected. The dataset deliberately carries no
    // Pakistan record: the one source with a disclosed method states its
    // figures are a modeled aggregate. A US figure under a Pakistan heading
    // would be worse than nothing, so market is NEVER relaxed.
    const report = analyse(file, { ...config, market: 'pakistan' });

    for (const entry of report.benchmarks) {
      expect(entry.available).toBe(false);
    }
    expect(unavailableComparison(report, 'ctr').reason).toBe('no_benchmark_for_market');
    expect(unavailableComparison(report, 'cpc').reason).toBe('no_benchmark_for_market');
    // The account's own figures are unchanged — only the comparison is gone.
    expect(report.analysis.summary.ctr).toBeCloseTo(2, 10);
  });

  it('reports only the missing value column', () => {
    const report = analyse(file, config);

    // Ramadan Deals holds 600,000 / 1,000,000 = 60% of spend, but its cost per
    // result (500.00) EQUALS the rest of the account's (500.00), so the
    // performance check returns `at_least_as_good` and the concentration is
    // not reported. Equal is not worse.
    expect(findingCodes(report)).toEqual(['MISSING_CONVERSION_VALUE']);
    expect(findingCodes(report)).not.toContain('SPEND_CONCENTRATION');
  });

  it('withholds the cost category it cannot score and grades the rest', () => {
    const report = analyse(file, config);

    // click_engagement:       70 x (-25.37 + 105) / 105 = 53.0867 -> 53
    // conversion_performance: no verified conversion-rate benchmark, so the
    //                         account is scored against itself: no campaign
    //                         spent and recorded zero results -> 0%  -> 100
    // cost_efficiency:        no CPA and no CPC comparison survives the
    //                         currency gate                          -> null
    // spend_distribution:     60% -> 100 - 80 x (10 / 50) = 84
    // tracking_coverage:      results yes, value no                  -> 60
    expect(categoryScore(report, 'click_engagement')).toBe(53);
    expect(categoryScore(report, 'conversion_performance')).toBe(100);
    expect(categoryScore(report, 'cost_efficiency')).toBeNull();
    expect(categoryScore(report, 'spend_distribution')).toBe(84);
    expect(categoryScore(report, 'tracking_coverage')).toBe(60);
    // Scored weight 25 + 30 + 10 + 15 = 80 of 100
    expect(report.grade.coverage).toBe(0.8);
    // (53x25 + 100x30 + 84x10 + 60x15) / 80 = 6065 / 80 = 75.8125 -> 76
    expect(report.grade.score).toBe(76);
    expect(report.grade.letter).toBe('C');
  });
});

/* ================================================================== *
 * 15. Insufficient data for a grade
 * ------------------------------------------------------------------
 * Three columns, four clicks and 3.50 of spend. At 25% coverage a
 * published "26 / F" would say the account failed, when what actually
 * happened is that the export omitted almost everything needed to
 * judge it. The categories that COULD be scored are still shown.
 * ================================================================== */

describe('golden 15 — insufficient data for a grade', () => {
  const file = '15-insufficient-data.csv';
  // Nothing stated beyond the two required fields. Both omissions are
  // supported states, and both produce notices rather than errors.
  const config: ConfigurationInput = { platform: 'google_ads', market: 'global_us' };

  it('totals what little there is', () => {
    const summary = analyse(file, config).analysis.summary;

    expect(summary.campaigns).toBe(2);
    // No impressions column at all.
    expect(summary.impressions).toBeNull();
    // 3 + 1 = 4
    expect(summary.clicks).toBe(4);
    // 2.50 + 1.00 = 3.50
    expect(summary.cost).toBeCloseTo(3.5, 10);
    expect(summary.conversions).toBeNull();
    expect(summary.conversionValue).toBeNull();

    // CTR = 4 / (no impressions) -> null. NOT 0, and not Infinity.
    expect(summary.ctr).toBeNull();
    // CPC = 3.50 / 4 = 0.875 — the one rate this file supports
    expectClose(summary.averageCpc, 0.875);
    expect(summary.cpm).toBeNull();
    expect(summary.conversionRate).toBeNull();
    expect(summary.cpa).toBeNull();
    expect(summary.roas).toBeNull();
  });

  it('names both omissions as notices and all five gaps as warnings', () => {
    const report = analyse(file, config);

    expect(report.configurationNotices.map((notice) => notice.code)).toEqual([
      'industry_not_selected',
      'currency_not_stated',
    ]);
    expect(warningCodes(report)).toEqual([
      'missing_conversions',
      'missing_impressions',
      'no_industry_selected',
      'currency_unknown',
      'reporting_period_unknown',
    ]);
  });

  it('compares nothing — one metric has no number, the other has no currency', () => {
    const report = analyse(file, config);

    for (const metric of ['ctr', 'cpm', 'conversionRate', 'cpa', 'roas'] as MetricKey[]) {
      expect(unavailableComparison(report, metric).reason).toBe('metric_unavailable');
    }
    // A cost per click of 0.875 exists, and a cross-industry record exists to
    // compare it against — but 0.875 of WHAT? Selecting a market does not tell
    // us the currency, and nothing here will guess one.
    const cpc = unavailableComparison(report, 'cpc');
    expect(cpc.reason).toBe('currency_unknown');
    expect(cpc.actual).toBeCloseTo(0.875, 10);
  });

  it('withholds the headline score and explains why', () => {
    const report = analyse(file, config);

    // click_engagement:       no CTR                            -> null
    // conversion_performance: no conversions column             -> null
    // cost_efficiency:        no comparison survives            -> null
    // spend_distribution:     2.50 / 3.50 = 71.4286%
    //                         -> 100 - 80 x (21.4286 / 50) = 65.7143 -> 66
    // tracking_coverage:      no outcome columns                -> 0
    expect(categoryScore(report, 'click_engagement')).toBeNull();
    expect(categoryScore(report, 'conversion_performance')).toBeNull();
    expect(categoryScore(report, 'cost_efficiency')).toBeNull();
    expect(categoryScore(report, 'spend_distribution')).toBe(66);
    expect(categoryScore(report, 'tracking_coverage')).toBe(0);

    // Scored weight 10 + 15 = 25 of 100, below the 40% publication floor.
    expect(report.grade.coverage).toBe(0.25);
    // The raw roll-up would be (66x10 + 0x15) / 25 = 660 / 25 = 26.4 -> 26,
    // and publishing "26 / F" would say the account failed. It is withheld.
    expect(report.grade.score).toBeNull();
    expect(report.grade.letter).toBeNull();
    expect(report.grade.scopeNote).toContain('only 25% of');
    expect(report.grade.scopeNote).toContain('at least 40%');

    // The breakdown survives: it is the single number that would mislead.
    expect(report.grade.categories).toHaveLength(5);
  });

  it('still reports the account-level facts it can stand behind', () => {
    const report = analyse(file, config);

    // No conversions column, and one campaign holds 71.43% of 3.50 of spend.
    expect(findingCodes(report)).toEqual(['MISSING_CONVERSION_TRACKING', 'SPEND_CONCENTRATION']);
    // Every rate rule needs a volume floor that four clicks cannot clear, so
    // nothing is inferred from them.
    expect(findingCodes(report)).not.toContain('HIGH_CPC_VS_ACCOUNT');
    expect(findingCodes(report)).not.toContain('LOW_CTR_VS_ACCOUNT');
  });
});

/* ================================================================== *
 * The label the spec requires
 * ================================================================== */

describe('golden fixtures carry their SYNTHETIC label', () => {
  it('states plainly that the data is synthetic and names every file', () => {
    const readme = readFileSync(join(FIXTURE_DIR, 'README.md'), 'utf8');

    // §11.H requires the label. It must not be dropped, softened, or allowed
    // to fall out of step with the directory.
    expect(readme).toContain('SYNTHETIC');
    expect(readme).toContain('NOT real industry research');

    const csvFiles = readdirSync(FIXTURE_DIR).filter((name) => name.endsWith('.csv')).sort();
    expect(csvFiles).toHaveLength(15);
    for (const name of csvFiles) {
      expect(readme).toContain(name);
    }
  });
});
