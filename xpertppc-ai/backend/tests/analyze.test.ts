import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { analyze } from '../src/engines/analyze';
import { parseReport } from '../src/engines/parse-report';

const app = createApp();

const GOOGLE = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Brand,10000,500,250,25,1000',
  'Generic,8000,80,400,0,0',
  'Total,18000,580,650,25,1000',
].join('\n');

describe('campaign analysis', () => {
  it('computes the account from the rows and drops the totals row', () => {
    const result = analyze(parseReport(GOOGLE));
    expect(result.summary.campaigns).toBe(2);
    expect(result.summary.clicks).toBe(580);
    expect(result.summary.cost).toBe(650);
    expect(result.summary.ctr).toBeCloseTo((580 / 18000) * 100, 5);
    expect(result.summary.averageCpc).toBeCloseTo(650 / 580, 5);
    expect(result.summary.roas).toBeCloseTo(1000 / 650, 5);
  });

  it('does not divide by zero when a campaign has no clicks', () => {
    const csv = 'Campaign,Impressions,Clicks,Cost\nBrand,1000,0,0\n';
    const result = analyze(parseReport(csv));
    expect(result.summary.ctr).toBe(0);
    expect(result.summary.averageCpc).toBeNull();
  });

  it('reports which columns the file lacked, and invents none of them', () => {
    const result = analyze(parseReport(GOOGLE));
    expect(result.missing).not.toContain('campaign');
    expect(result.missing).toContain('reach');
    // `analyze` no longer generates findings. It used to run its own rules
    // alongside the detection engine, and the two could describe the same
    // account differently inside one response. Findings now come from one
    // engine and are attached by the audit assembler.
    expect(result.findings).toEqual([]);
  });

  it('rejects a file with no campaign column', async () => {
    const response = await request(app)
      .post('/api/v1/google-ads/analyze')
      .field('market', 'global_us')
      .attach('file', Buffer.from('Clicks,Cost\n10,5\n'), 'report.csv');
    expect(response.status).toBe(422);
    expect(response.body.error).toMatch(/campaign column/i);
  });

  it('returns the analysis as JSON and as a PDF', async () => {
    const json = await request(app)
      .post('/api/v1/meta-ads/analyze')
      .field('market', 'global_us')
      .attach('file', Buffer.from(GOOGLE), 'meta.csv');
    expect(json.status).toBe(200);
    expect(json.body.summary.conversions).toBe(25);

    const pdf = await request(app)
      .post('/api/v1/google-ads/analyze?format=pdf')
      .field('market', 'global_us')
      .attach('file', Buffer.from(GOOGLE), 'google.csv')
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 4).toString()).toBe('%PDF');
  });
});

/* ───────────── weighted CTR regression ───────────── */

/**
 * The exact file that produced the contradictory report: 576 clicks on 17,888
 * impressions is 3.22%, but a mean of the two campaigns' CTR percentages is
 * 2.90%. The account was being described both ways in one document.
 */
const WEIGHTED_FIXTURE = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Generic,7000,100,400.00,0,0.00',
  'Brand,10888,476,245.12,8,993.48',
].join('\n');

describe('account CTR is weighted, never a mean of percentages', () => {
  it('reports 3.22% for 576 clicks on 17,888 impressions', () => {
    const result = analyze(parseReport(WEIGHTED_FIXTURE));
    expect(result.summary.ctr).toBeCloseTo(3.22, 2);

    // The number the bug produced. Averaging 1.43% and 4.37% gives 2.90%,
    // handing a 7,000-impression campaign the same vote as a 10,888-impression one.
    const unweighted =
      result.campaigns.reduce((total, campaign) => total + (campaign.ctr ?? 0), 0) / result.campaigns.length;
    expect(unweighted).toBeCloseTo(2.9, 2);
    expect(result.summary.ctr).not.toBeCloseTo(unweighted, 2);
  });

  it("compares Generic's 1.43% against 3.22%, not 2.90%", async () => {
    const { buildAuditReport } = await import('../src/engines/audit-report');
    const { resolveConfiguration } = await import('../src/config');
    const resolved = resolveConfiguration({
      platform: 'google_ads',
      market: 'global_us',
      industry: 'dental',
      currency: 'USD',
    });
    if (!resolved.ok) throw new Error('fixture rejected');

    const report = buildAuditReport({ csv: WEIGHTED_FIXTURE, config: resolved.config });

    // The ACCOUNT figure is the weighted one: 576 / 17,888.
    expect(report.analysis.summary.ctr).toBeCloseTo(3.22, 2);

    const finding = report.findings.find((item) => item.code === 'LOW_CTR_VS_ACCOUNT');
    expect(finding).toBeDefined();

    // The comparison excludes the campaign being judged, so its reference is
    // Brand alone: 476 / 10,888 = 4.37%. That is still a weighted figure —
    // clicks over impressions — which is the guarantee that matters.
    const text = JSON.stringify(finding);
    expect(text).toContain('1.43');
    expect(text).toContain('4.37');

    // 2.90% is the mean of the two campaigns' CTR percentages. It is what the
    // bug produced, and it must appear nowhere in the report: averaging
    // percentages gives a 7,000-impression campaign the same vote as a
    // 10,888-impression one.
    expect(JSON.stringify(report)).not.toContain('2.90');
  });
});
