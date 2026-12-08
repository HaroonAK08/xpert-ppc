import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';

const app = createApp();
const FIXTURE = Buffer.from(
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value\nGeneric,7000,100,400.00,0,0.00\nBrand,10888,476,245.12,8,993.48\n',
);

describe('analyze route carries the audit', () => {
  it('returns the audit alongside the original shape', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'global_us')
      .field('industry', 'dental')
      .field('currency', 'USD')
      .attach('file', FIXTURE, 'report.csv');

    expect(response.status).toBe(200);
    expect(response.body.summary.ctr).toBeCloseTo(3.22, 2);
    expect(response.body.audit).toBeDefined();
    expect(response.body.audit.context.market).toBe('global_us');
    expect(response.body.audit.context.industry).toBe('dental');
    expect(response.body.audit.findings.length).toBeGreaterThan(0);
    expect(response.body.audit.recommendations.length).toBeGreaterThan(0);
    expect(response.body.audit.scopeNote).toMatch(/does not evaluate/i);
  });

  it('REJECTS an unknown market instead of quietly substituting one', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'atlantis')
      .field('industry', 'dental')
      .attach('file', FIXTURE, 'report.csv');

    // It used to answer 200 with market silently rewritten to global_us, so a
    // typo produced a confident report about a market nobody asked for.
    expect(response.status).toBe(400);
    expect(response.body.issues.map((issue: { field: string }) => issue.field)).toContain('market');
    expect(response.body.error).toMatch(/not a market/i);
  });

  it('REJECTS an unknown industry rather than matching an approximate one', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'global_us')
      .field('industry', 'not-a-real-industry')
      .attach('file', FIXTURE, 'report.csv');

    expect(response.status).toBe(400);
    expect(response.body.issues[0].field).toBe('industry');
  });

  it('accepts an unselected industry as a supported state, with a notice', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'global_us')
      .attach('file', FIXTURE, 'report.csv');

    expect(response.status).toBe(200);
    expect(response.body.audit.context.industry).toBeNull();
    expect(response.body.audit.configurationNotices.map((n: { code: string }) => n.code))
      .toContain('industry_not_selected');
  });

  it('requires a subcategory for an industry whose business models differ', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'global_us')
      .field('industry', 'automotive')
      .attach('file', FIXTURE, 'report.csv');

    // A dealership and a repair shop do not share a cost per acquisition, and
    // the parent used to silently receive the cross-industry figure.
    expect(response.status).toBe(400);
    expect(response.body.issues[0].code).toBe('subcategory_required');
  });

  it('accepts automotive WITH a subcategory and benchmarks against that subcategory', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'global_us')
      .field('industry', 'automotive')
      .field('subcategory', 'automotive-repair-service-parts')
      .field('currency', 'USD')
      .attach('file', FIXTURE, 'report.csv');

    expect(response.status).toBe(200);
    expect(response.body.audit.context.benchmarkKey).toBe('automotive-repair-service-parts');
  });

  it('rejects a currency it does not recognise instead of echoing it back', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'global_us')
      .field('currency', '<b>x</b>')
      .attach('file', FIXTURE, 'report.csv');

    expect(response.status).toBe(400);
    expect(response.body.issues[0].field).toBe('currency');
  });
});

describe('one account, one set of numbers', () => {
  it('quotes the weighted 3.22% in the top-level findings, never 2.90%', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'pakistan')
      .field('industry', 'restaurants-food')
      .attach('file', FIXTURE, 'report.csv');

    expect(response.status).toBe(200);

    // The account figure is the weighted one: 576 / 17,888.
    expect(response.body.summary.ctr).toBeCloseTo(3.22, 2);

    // The CTR finding compares against the REST of the account — Brand alone,
    // 476 / 10,888 = 4.37% — because a campaign cannot be below an average it
    // is itself inside. Still weighted; still clicks over impressions.
    const everyMessage = JSON.stringify([response.body.findings, response.body.audit.findings]);
    expect(everyMessage).toContain('4.37');

    // 2.90% is the mean of the two campaigns' CTR percentages — what the bug
    // produced. Both finding lists are served in one payload, so neither may
    // reintroduce it.
    expect(JSON.stringify(response.body)).not.toContain('2.90');
  });

  it('serves Pakistan with no benchmark figure and no borrowed source', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'pakistan')
      .field('industry', 'restaurants-food')
      .attach('file', FIXTURE, 'report.csv');

    for (const comparison of response.body.audit.benchmarks) {
      expect(comparison.available).toBe(false);
      expect(comparison.benchmark).toBeUndefined();
      expect(comparison.source).toBeUndefined();
    }
    expect(JSON.stringify(response.body.audit.benchmarks)).not.toMatch(/wordstream|localiq/i);
  });

  it('states the currency and period as unknown rather than assuming them', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'pakistan')
      .attach('file', FIXTURE, 'report.csv');

    expect(response.body.audit.context.currency).toBeNull();
    expect(response.body.audit.reportingPeriod.source).toBe('unknown');
    expect(response.body.audit.reportingPeriod.label).toBeNull();

    const codes = response.body.audit.dataWarnings.map((warning: { code: string }) => warning.code);
    expect(codes).toContain('currency_unknown');
    expect(codes).toContain('reporting_period_unknown');
  });

  it('serves the saved shape and the live shape identically', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'global_us')
      .field('industry', 'dental')
      .field('currency', 'USD')
      .attach('file', FIXTURE, 'report.csv');

    // What gets stored is this payload. `summary` must sit at the top level,
    // which is where the saved-report page reads it from.
    expect(response.body.summary).toBeDefined();
    expect(response.body.campaigns.length).toBe(2);
    expect(response.body.audit.grade.coverage).toBeGreaterThan(0);
  });
});
