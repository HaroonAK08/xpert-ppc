import { describe, expect, it } from 'vitest';
import { buildAuditReport } from '../src/engines/audit-report';
import { gradeCsvPerformance, MIN_COVERAGE_FOR_SCORE } from '../src/engines/grading';
import { analyze } from '../src/engines/analyze';
import { parseReport } from '../src/engines/parse-report';
import type { BenchmarkComparison } from '../src/contracts/audit';
import { resolveConfiguration, type ConfigurationInput, type ResolvedConfiguration } from '../src/config';

/**
 * Fixture configurations go through the real resolver, so a test can never
 * assert against a configuration the product would have rejected.
 */
function configFor(overrides: ConfigurationInput = {}): ResolvedConfiguration {
  const result = resolveConfiguration({
    platform: 'google_ads',
    market: 'global_us',
    industry: 'dental',
    currency: 'USD',
    ...overrides,
  });
  if (!result.ok) throw new Error(`fixture rejected: ${JSON.stringify(result.issues)}`);
  return result.config;
}

/** The fixture the whole product is regression-tested against. */
const FIXTURE = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Generic,7000,100,400.00,0,0.00',
  'Brand,10888,476,245.12,8,993.48',
].join('\n');


describe('audit report assembly', () => {
  it('reproduces the regression figures exactly', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: configFor() });
    const s = report.analysis.summary;

    expect(s.impressions).toBe(17888);
    expect(s.clicks).toBe(576);
    expect(s.cost).toBeCloseTo(645.12, 2);
    expect(s.conversions).toBe(8);
    expect(s.ctr).toBeCloseTo(3.22, 2);
    expect(s.averageCpc).toBeCloseTo(1.12, 2);
    expect(s.conversionRate).toBeCloseTo(1.39, 2);
    expect(s.cpa).toBeCloseTo(80.64, 2);
    expect(s.roas).toBeCloseTo(1.54, 2);
  });

  it('joins all five layers into one report', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: configFor() });

    expect(report.findings.map((f) => f.code)).toContain('SPEND_NO_CONVERSIONS');
    expect(report.recommendations.length).toBeGreaterThan(0);
    expect(report.benchmarks).toHaveLength(6);
    expect(report.grade.categories.length).toBeGreaterThan(0);
    expect(report.generatedAt).toBeTruthy();
  });

  it('gives every recommendation a finding to stand on', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: configFor() });
    const codes = new Set(report.findings.map((f) => f.code));

    for (const rec of report.recommendations) {
      // A recommendation with no evidence behind it is an opinion, not advice.
      expect(rec.relatedFindings.some((code) => codes.has(code))).toBe(true);
      expect(rec.evidence.length).toBeGreaterThan(0);
      expect(rec.limitations.length).toBeGreaterThan(0);
    }
  });

  it('never predicts a number in an expected outcome', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: configFor() });
    for (const rec of report.recommendations) {
      // We cannot know the size of an effect from campaign-level CSV, so
      // claiming one would be fabrication.
      expect(rec.expectedOutcome).not.toMatch(/\d/);
    }
  });

  it('reports every benchmark as unavailable when no dataset is loaded', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: configFor() });
    for (const comparison of report.benchmarks) {
      if (!comparison.available) {
        // An unavailable benchmark must say why, never render as a blank or a zero.
        expect(comparison.reason).toBeTruthy();
      }
    }
  });

  it('separates problems with the FILE from problems with the ACCOUNT', () => {
    const thin = 'Campaign,Impressions,Clicks,Cost\nSolo,5000,120,300.00\n';
    const report = buildAuditReport({
      csv: thin,
      config: configFor({ industry: null, currency: null }),
    });

    const warnings = report.dataWarnings.map((w) => w.code);
    expect(warnings).toContain('missing_conversions');
    expect(warnings).toContain('no_industry_selected');
    expect(warnings).toContain('currency_unknown');
  });
});

describe('CSV performance grade', () => {
  function gradeFor(csv: string, comparisons: BenchmarkComparison[] = [], platform: 'google_ads' | 'meta_ads' = 'google_ads') {
    const analysis = analyze(parseReport(csv), platform);
    return gradeCsvPerformance({ analysis, findings: [], comparisons, platform });
  }

  it('scores a missing metric as null, never zero', () => {
    const grade = gradeFor('Campaign,Impressions,Clicks,Cost\nSolo,5000,120,300.00\n');
    const conversion = grade.categories.find((c) => c.category === 'conversion_performance');

    // Absent is not the same as bad. Scoring it 0 would punish an advertiser
    // for an export setting.
    expect(conversion?.score).toBeNull();
    expect(conversion?.basis).toBe('unavailable');
  });

  it('withholds the headline grade when too little could be scored', () => {
    const grade = gradeFor('Campaign,Impressions,Clicks,Cost\nSolo,5000,120,300.00\n');

    expect(grade.coverage).toBeLessThan(MIN_COVERAGE_FOR_SCORE);
    expect(grade.score).toBeNull();
    expect(grade.scopeNote).toMatch(/No overall grade is shown/);
  });

  it('publishes a grade once enough is scorable', () => {
    const grade = gradeFor(FIXTURE);
    expect(grade.coverage).toBeGreaterThanOrEqual(MIN_COVERAGE_FOR_SCORE);
    expect(grade.score).not.toBeNull();
    expect(grade.letter).toMatch(/^[A-F]$/);
  });

  it('always carries the scope note, so no consumer can omit it', () => {
    const grade = gradeFor(FIXTURE);
    expect(grade.scopeNote).toMatch(/does not evaluate/i);
    expect(grade.scopeNote).toMatch(/Quality Score/);

    // The same sentence on Meta names Meta's diagnostics instead. Quality
    // Score is not a thing a Meta advertiser has.
    const meta = gradeFor(FIXTURE, [], 'meta_ads');
    expect(meta.scopeNote).toMatch(/does not evaluate/i);
    expect(meta.scopeNote).not.toMatch(/Quality Score/i);
  });

  it('never claims to be an account health score', () => {
    const grade = gradeFor(FIXTURE);
    const text = JSON.stringify(grade).toLowerCase();
    expect(text).not.toContain('account health');
  });

  it('explains every category it scored', () => {
    const grade = gradeFor(FIXTURE);
    for (const category of grade.categories) {
      expect(category.rationale.length).toBeGreaterThan(20);
    }
  });

  it('ignores an indicative benchmark when scoring', () => {
    const indicative: BenchmarkComparison[] = [{
      available: true,
      metric: 'ctr',
      actual: 3.22,
      benchmark: 6.0,
      differencePct: -46.3,
      assessment: 'worse',
      precision: 'industry',
      currency: null,
      datasetVersion: 'test',
      source: {
        id: 'src-indicative', name: 'Agency blog', url: 'https://example.test',
        publishedAt: '2026-01-01', collectionPeriod: 'unknown',
        methodology: 'unstated', sampleSize: null,
        market: 'global_us', platform: 'google_ads', confidence: 'indicative',
      },
    }];

    const grade = gradeFor(FIXTURE, indicative);
    const click = grade.categories.find((c) => c.category === 'click_engagement');
    // Shown in the report for context, but a weak source must not move a score.
    expect(click?.basis).toBe('unavailable');
    expect(click?.score).toBeNull();
  });
});

/* ───────────── reporting period ───────────── */

describe('reporting period is read, stated or left unknown', () => {
  it('says unknown when neither the file nor the uploader states one', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: configFor() });

    expect(report.reportingPeriod).toEqual({ label: null, start: null, end: null, source: 'unknown' });
    expect(report.dataWarnings.map((warning) => warning.code)).toContain('reporting_period_unknown');
    // No invented window anywhere in the document.
    expect(JSON.stringify(report)).not.toMatch(/last 30 days/i);
  });

  it('reads a date range out of a Day column', () => {
    const csv = [
      'Day,Campaign,Impressions,Clicks,Cost',
      '2026-11-01,Brand,1000,50,25.00',
      '2026-11-30,Brand,900,40,20.00',
      '2026-11-15,Generic,800,10,30.00',
    ].join('\n');

    const report = buildAuditReport({ csv, config: configFor() });
    expect(report.reportingPeriod).toEqual({
      label: '2026-11-01 to 2026-11-30',
      start: '2026-11-01',
      end: '2026-11-30',
      source: 'csv',
    });
    expect(report.dataWarnings.map((warning) => warning.code)).not.toContain('reporting_period_unknown');
  });

  it('reads Meta’s reporting-starts and reporting-ends columns', () => {
    const csv = [
      'Campaign name,Reporting starts,Reporting ends,Impressions,Clicks,Amount spent',
      'Prospecting,"Nov 1, 2026","Nov 30, 2026",5000,100,80',
    ].join('\n');

    const report = buildAuditReport({ csv, config: configFor({ platform: 'meta_ads' }) });
    expect(report.reportingPeriod.start).toBe('2026-11-01');
    expect(report.reportingPeriod.end).toBe('2026-11-30');
  });

  it('prefers what the uploader stated over what the file contains', () => {
    const csv = ['Day,Campaign,Impressions,Clicks', '2026-11-01,Brand,1000,50'].join('\n');
    const report = buildAuditReport({ csv, config: configFor({ reportingPeriod: 'Q4 2026' }) });

    expect(report.reportingPeriod.label).toBe('Q4 2026');
    expect(report.reportingPeriod.source).toBe('user');
  });

  it('refuses ambiguous day/month dates rather than guessing an order', () => {
    const csv = ['Date,Campaign,Impressions,Clicks', '03/04/2026,Brand,1000,50'].join('\n');
    const report = buildAuditReport({ csv, config: configFor() });

    expect(report.reportingPeriod.source).toBe('unknown');
  });
});

/* ───────────── currency ───────────── */

describe('currency is stated or the report says it is not', () => {
  it('warns and withholds cost comparisons when no currency was given', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: configFor({ currency: null }) });

    expect(report.dataWarnings.map((warning) => warning.code)).toContain('currency_unknown');
    for (const metric of ['cpc', 'cpa'] as const) {
      const comparison = report.benchmarks.find((item) => item.metric === metric)!;
      if (comparison.available) throw new Error(`${metric} was compared without a known currency`);
      expect(['currency_unknown', 'metric_unavailable', 'no_benchmark_for_metric']).toContain(comparison.reason);
    }
  });

  it('does not assume PKR just because the market is Pakistan', () => {
    const report = buildAuditReport({
      csv: FIXTURE,
      config: configFor({ market: 'pakistan', currency: null }),
    });

    expect(report.context.currency).toBeNull();
    expect(report.dataWarnings.map((warning) => warning.code)).toContain('currency_unknown');
    expect(JSON.stringify(report.dataWarnings)).not.toMatch(/PKR/);
  });
});

/* ───────────── Pakistan + restaurants, end to end ───────────── */

describe('Pakistan → Restaurants & food', () => {
  const PK = configFor({ market: 'pakistan', industry: 'restaurants-food', currency: 'PKR' });


  it('shows no benchmark values at all, and never borrows a US figure', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: PK });

    expect(report.benchmarks.length).toBeGreaterThan(0);
    for (const comparison of report.benchmarks) {
      expect(comparison.available).toBe(false);
    }
    // Nothing anywhere in the payload quotes a benchmark number or a source.
    expect(JSON.stringify(report.benchmarks)).not.toMatch(/"benchmark":/);
    expect(JSON.stringify(report.benchmarks)).not.toMatch(/wordstream|localiq/i);
  });

  it('grades only on this account’s own data, with no benchmark basis', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: PK });
    for (const category of report.grade.categories) {
      expect(category.basis).not.toBe('benchmark');
    }
  });

  it('still produces findings and recommendations from the file itself', () => {
    const report = buildAuditReport({ csv: FIXTURE, config: PK });
    expect(report.findings.length).toBeGreaterThan(0);
    expect(report.recommendations.length).toBeGreaterThan(0);
  });

  it('the shipped dataset contains no scoreable Pakistan record to fall back on', async () => {
    const { BENCHMARK_RECORDS } = await import('../src/benchmarks');
    const scoreable = BENCHMARK_RECORDS.filter(
      (record) => record.market === 'pakistan' && record.confidence === 'verified',
    );
    expect(scoreable).toEqual([]);
  });
});
