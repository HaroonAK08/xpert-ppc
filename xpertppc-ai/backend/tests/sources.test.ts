import { describe, expect, it } from 'vitest';
import { csvAdapter, getAdapter, implementedSources } from '../src/sources';
import { DATA_SOURCE_KINDS } from '../src/contracts/canonical';
import { resolveConfiguration, type ResolvedConfiguration } from '../src/config';
import { buildAuditReport } from '../src/engines/audit-report';

/**
 * The source abstraction.
 *
 * The point of these tests is that the analysis engines no longer know where
 * their numbers came from, and that the sources we have NOT built announce
 * themselves as missing rather than quietly behaving like an empty CSV.
 */

const FIXTURE = [
  'Campaign,Impressions,Clicks,Cost,Conversions,Conv. value',
  'Generic,7000,100,400.00,0,0.00',
  'Brand,10888,476,245.12,8,993.48',
].join('\n');

function configFor(overrides: Record<string, unknown> = {}): ResolvedConfiguration {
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

describe('adapter registry', () => {
  it('implements the CSV source and only the CSV source', () => {
    expect(implementedSources()).toEqual(['csv_upload']);
    expect(getAdapter('csv_upload').id).toMatch(/^csv@/);
  });

  it.each(DATA_SOURCE_KINDS.filter((kind) => kind !== 'csv_upload'))(
    'refuses "%s" loudly instead of falling back to CSV',
    (kind) => {
      // A silent fallback would analyse an empty dataset and report
      // confidently on nothing, which is worse than an error.
      expect(() => getAdapter(kind)).toThrow(/No adapter is implemented/);
    },
  );
});

describe('the CSV adapter produces a canonical dataset', () => {
  const dataset = csvAdapter.load({ payload: FIXTURE, reference: 'export.csv', config: configFor() });

  it('carries provenance naming the source, the adapter and the exact bytes', () => {
    expect(dataset.provenance.kind).toBe('csv_upload');
    expect(dataset.provenance.adapter).toMatch(/^csv@/);
    expect(dataset.provenance.reference).toBe('export.csv');
    expect(dataset.provenance.fingerprint).toMatch(/^[a-f0-9]{32}$/);
  });

  it('fingerprints the input, so identical bytes stamp identically and changed bytes do not', () => {
    const again = csvAdapter.load({ payload: FIXTURE, reference: 'export.csv', config: configFor() });
    expect(again.provenance.fingerprint).toBe(dataset.provenance.fingerprint);

    const changed = csvAdapter.load({ payload: FIXTURE.replace('7000', '7001'), config: configFor() });
    expect(changed.provenance.fingerprint).not.toBe(dataset.provenance.fingerprint);
  });

  it('reports what happened to the input in counts, not prose', () => {
    expect(dataset.ingestion.rowsAccepted).toBe(2);
    expect(dataset.ingestion.rowsDroppedAsTotals).toBe(0);
    expect(dataset.ingestion.columnsRecognized).toContain('campaign');
    expect(dataset.ingestion.delimiter).toBe(',');
  });

  it('separates observed values from derived ones', () => {
    const generic = dataset.campaigns.find((campaign) => campaign.name === 'Generic')!;
    // Observed: exactly what the file said.
    expect(generic.observed.clicks).toBe(100);
    expect(generic.observed.impressions).toBe(7000);
    // Derived: computed by the metrics engine, by nobody else.
    expect(generic.derived.ctr).toBeCloseTo((100 / 7000) * 100, 10);
    // ROAS is 0, not null. The file REPORTED zero conversion value against
    // real spend, which is a measurement — the campaign returned nothing.
    // Null is reserved for "the file did not say".
    expect(generic.derived.roas).toBe(0);
    expect(generic.derived.cpa).toBeNull(); // zero conversions: undefined, not infinite
  });

  it('computes the account WEIGHTED, not as a mean of campaigns', () => {
    expect(dataset.account.observed.clicks).toBe(576);
    expect(dataset.account.observed.impressions).toBe(17888);
    expect(dataset.account.derived.ctr).toBeCloseTo(3.22, 2);

    const mean =
      dataset.campaigns.reduce((total, campaign) => total + (campaign.derived.ctr ?? 0), 0) / dataset.campaigns.length;
    expect(mean).toBeCloseTo(2.9, 2);
    expect(dataset.account.derived.ctr).not.toBeCloseTo(mean, 2);
  });

  it('never infers a currency the uploader did not give and the file did not state', () => {
    const anonymous = csvAdapter.load({ payload: FIXTURE, config: configFor({ currency: null, market: 'pakistan' }) });
    expect(anonymous.account.currency).toBeNull();
    expect(anonymous.account.currencySource).toBeNull();
  });

  it('reads a currency the EXPORT states, and says that is where it came from', () => {
    const meta = [
      'Campaign name,Impressions,Link clicks,Amount spent (PKR),Results',
      'Prospecting,52000,1300,"145600.00",64',
    ].join('\n');
    const dataset = csvAdapter.load({
      payload: meta,
      config: configFor({ platform: 'meta_ads', market: 'pakistan', currency: null }),
    });
    expect(dataset.account.currency).toBe('PKR');
    expect(dataset.account.currencySource).toBe('csv');
  });
});

describe('the pipeline accepts a dataset, not only a CSV string', () => {
  it('produces the same report from a pre-adapted dataset as from raw CSV', () => {
    const config = configFor();
    const fromCsv = buildAuditReport({ csv: FIXTURE, config });
    const fromDataset = buildAuditReport({ dataset: csvAdapter.load({ payload: FIXTURE, config }), config });

    expect(fromDataset.analysis.summary).toEqual(fromCsv.analysis.summary);
    expect(fromDataset.findings.map((finding) => finding.code)).toEqual(fromCsv.findings.map((finding) => finding.code));
    expect(fromDataset.grade.score).toBe(fromCsv.grade.score);
  });

  it('stamps engine, rules, dataset, config and the input fingerprint', () => {
    const report = buildAuditReport({ csv: FIXTURE, reference: 'export.csv', config: configFor() });
    expect(report.stamp.engineVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(report.stamp.ruleRegistryVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(report.stamp.configVersion).toBeTruthy();
    expect(report.stamp.benchmarkDatasetVersion).not.toBe('unversioned');
    expect(report.stamp.inputFingerprint).toBe(report.provenance.fingerprint);
    expect(report.stamp.sourceAdapter).toMatch(/^csv@/);
  });

  it('refuses a dataset whose source produced no parsed report, rather than analysing nothing', () => {
    const config = configFor();
    const dataset = csvAdapter.load({ payload: FIXTURE, config });
    const withoutReport = { ...dataset, report: undefined };
    expect(() => buildAuditReport({ dataset: withoutReport, config })).toThrow(/no parsed report/i);
  });
});
