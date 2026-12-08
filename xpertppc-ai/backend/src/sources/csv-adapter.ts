/**
 * The CSV adapter: an uploaded export becomes an `AdDataset`.
 *
 * It owns the mapping from the parser's CSV-shaped output to the canonical
 * model, and it is the only place that mapping exists. Everything downstream
 * reads the canonical shape.
 */

import { createHash } from 'node:crypto';
import type { AdDataset, CanonicalCampaign, IngestionReport, SourceProvenance } from '../contracts/canonical';
import type { ResolvedConfiguration } from '../config';
import { deriveMetrics, summarize, type MetricTotals } from '../engines/metrics';
import { parseReport, type CampaignRow, type ParsedReport } from '../engines/parse-report';
import type { AdapterInput, SourceAdapter } from './index';

const ADAPTER_ID = 'csv@1';

function totalsOf(row: CampaignRow): MetricTotals {
  return {
    impressions: row.impressions,
    clicks: row.clicks,
    cost: row.cost,
    conversions: row.conversions,
    conversionValue: row.conversionValue,
  };
}

/**
 * Rows sharing a name are one campaign. A segmented export (by day, device or
 * placement) puts the same campaign on several rows, and summing them is the
 * only way the account total comes out right.
 */
function groupRows(rows: readonly CampaignRow[]): Map<string, CampaignRow[]> {
  const groups = new Map<string, CampaignRow[]>();
  for (const row of rows) {
    const existing = groups.get(row.name) ?? [];
    existing.push(row);
    groups.set(row.name, existing);
  }
  return groups;
}

function ingestionOf(report: ParsedReport): IngestionReport {
  const flagged = new Set<string>();
  for (const issue of report.issues) {
    for (const name of issue.campaigns ?? []) flagged.add(name);
  }
  return {
    rowsSeen: report.rowCount,
    rowsAccepted: report.rows.length,
    rowsDroppedAsTotals: report.totalsRowsDropped,
    droppedTotalsRows: report.droppedTotalsRows,
    rowsFlagged: flagged.size,
    columnsRecognized: report.recognized.map(String),
    columnsMissing: report.missing.map(String),
    delimiter: report.delimiter,
    headers: report.headers,
    preamble: report.preamble,
    issues: report.issues.map((issue) => ({
      code: issue.code,
      message: issue.message,
      ...(issue.campaigns && issue.campaigns.length > 0 ? { campaigns: issue.campaigns } : {}),
    })),
  };
}

export const csvAdapter: SourceAdapter = {
  kind: 'csv_upload',
  id: ADAPTER_ID,

  load(input: AdapterInput): AdDataset {
    const report = parseReport(input.payload);
    const config = input.config;

    const provenance: SourceProvenance = {
      kind: 'csv_upload',
      adapter: ADAPTER_ID,
      reference: input.reference ?? null,
      ingestedAt: new Date().toISOString(),
      // Over the exact bytes analysed, so the same upload always stamps the
      // same value and a changed upload always stamps a different one.
      fingerprint: createHash('sha256').update(input.payload, 'utf8').digest('hex').slice(0, 32),
    };

    const campaigns: CanonicalCampaign[] = [...groupRows(report.rows).entries()].map(([name, rows]) => {
      const summary = summarize(rows.map(totalsOf));
      return {
        id: null,
        name,
        platform: config.platform,
        // A CSV export does not state its campaign type. The resolved
        // configuration may, because the uploader may have said so.
        campaignType: config.campaignType,
        objective: null,
        status: null,
        observed: {
          impressions: summary.impressions,
          clicks: summary.clicks,
          cost: summary.cost,
          conversions: summary.conversions,
          conversionValue: summary.conversionValue,
        },
        derived: deriveMetrics(summary),
        dateRange: report.reportingPeriod,
        sourceRows: rows.length,
      };
    });

    const account = summarize(report.rows.map(totalsOf));
    // The uploader's word wins; the file is consulted only when they said
    // nothing. Neither is invented.
    const currency = config.currency ?? report.detectedCurrency ?? null;
    const currencySource = config.currency ? 'user' : report.detectedCurrency ? 'csv' : null;

    return {
      account: {
        id: null,
        name: input.reference ?? null,
        platform: config.platform,
        market: config.market,
        currency,
        currencySource,
        industry: config.industry?.id ?? null,
        subcategory: config.subcategory?.id ?? null,
        businessModel: null,
        reportingPeriod: config.reportingPeriod
          ? { label: config.reportingPeriod, start: null, end: null, source: 'user' }
          : report.reportingPeriod
            ? {
                label: `${report.reportingPeriod.start} to ${report.reportingPeriod.end}`,
                start: report.reportingPeriod.start,
                end: report.reportingPeriod.end,
                source: 'csv',
              }
            : { label: null, start: null, end: null, source: 'unknown' },
        observed: {
          impressions: account.impressions,
          clicks: account.clicks,
          cost: account.cost,
          conversions: account.conversions,
          conversionValue: account.conversionValue,
        },
        derived: deriveMetrics(account),
      },
      campaigns,
      provenance,
      ingestion: ingestionOf(report),
      report,
    };
  },
};
