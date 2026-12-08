/**
 * The account summary: totals, per-campaign figures and what the file lacked.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT THIS FILE NO LONGER DOES
 * ──────────────────────────────────────────────────────────────────────────
 * It used to generate its own findings, with its own thresholds, alongside
 * `detection.ts` doing the same job with different ones. Both lists were
 * served in the same API response and the PDF rendered the legacy one — so a
 * single account could be told its CTR was below a 2.90% average on paper and
 * below a 3.22% average on screen, from one upload.
 *
 * Findings now come from exactly one engine. `findings` here is filled in by
 * `audit-report.ts` from the detection layer, so the field keeps working for
 * existing consumers without being a second source of truth.
 *
 * All arithmetic goes through `metrics.ts`. This file does none of its own.
 */

import { findPlatform, type Platform } from '../config';
import { summarize, type MetricSummary, type MetricTotals } from './metrics';
import type { CampaignRow, ParsedReport, ReportColumn } from './parse-report';

export type Finding = { severity: 'high' | 'medium' | 'info'; campaign: string; message: string };

export type CampaignSummary = {
  name: string;
  impressions: number | null;
  clicks: number | null;
  cost: number | null;
  conversions: number | null;
  conversionValue: number | null;
  ctr: number | null;
  cpc: number | null;
  cpm: number | null;
  conversionRate: number | null;
  cpa: number | null;
  roas: number | null;
};

export type Analysis = {
  summary: {
    campaigns: number;
    impressions: number | null;
    clicks: number | null;
    cost: number | null;
    conversions: number | null;
    conversionValue: number | null;
    ctr: number | null;
    /** Kept under this name because the UI reads it. It is `cpc` from metrics.ts. */
    averageCpc: number | null;
    cpm: number | null;
    conversionRate: number | null;
    cpa: number | null;
    roas: number | null;
  };
  campaigns: CampaignSummary[];
  /** Filled by the audit assembler from the detection engine. Never computed here. */
  findings: Finding[];
  recognized: ReportColumn[];
  missing: ReportColumn[];
  limitations: string[];
  /**
   * Totals built from only some of the rows, because other rows had that cell
   * blank. Printed as a caveat rather than silently implying completeness.
   */
  incompleteTotals: string[];
};

function toTotals(row: CampaignRow): MetricTotals {
  return {
    impressions: row.impressions,
    clicks: row.clicks,
    cost: row.cost,
    conversions: row.conversions,
    conversionValue: row.conversionValue,
  };
}

function toCampaignSummary(name: string, summary: MetricSummary): CampaignSummary {
  return {
    name,
    impressions: summary.impressions,
    clicks: summary.clicks,
    cost: summary.cost,
    conversions: summary.conversions,
    conversionValue: summary.conversionValue,
    ctr: summary.ctr,
    cpc: summary.cpc,
    cpm: summary.cpm,
    conversionRate: summary.conversionRate,
    cpa: summary.cpa,
    roas: summary.roas,
  };
}

/** Rows sharing a campaign name are summed. One campaign, one row in the output. */
export function groupByCampaign(rows: readonly CampaignRow[]): Map<string, CampaignRow[]> {
  const groups = new Map<string, CampaignRow[]>();
  for (const row of rows) {
    const existing = groups.get(row.name) ?? [];
    existing.push(row);
    groups.set(row.name, existing);
  }
  return groups;
}

/**
 * `platform` is required, not defaulted.
 *
 * The limitations below name diagnostics that do not exist on both platforms.
 * A default would silently pick one, which is exactly how a Meta advertiser
 * came to be told that their Quality Score was not evaluated.
 */
export function analyze(report: ParsedReport, platform: Platform): Analysis {
  const groups = groupByCampaign(report.rows);
  const campaigns = [...groups.entries()].map(([name, rows]) =>
    toCampaignSummary(name, summarize(rows.map(toTotals))),
  );

  // The account figure is the weighted one: totals divided by totals, not an
  // average of the per-campaign rates above.
  const account = summarize(report.rows.map(toTotals));

  const limitations: string[] = [];
  // "The column is absent" and "the column is there and empty" are different
  // facts with different remedies, and saying the first when the second is
  // true sends someone to re-export a file that already has the column.
  for (const [column, label, consequence] of [
    ['conversions', 'conversions', 'conversion rate and cost per conversion are not graded'],
    ['conversionValue', 'conversion value', 'return on ad spend is not graded'],
  ] as const) {
    const present = report.recognized.includes(column);
    const readable = report.rows.some((row) => row[column] !== null);
    if (readable) continue;
    limitations.push(
      present
        ? `The ${label} column is present but every row is empty, so ${consequence}.`
        : `No ${label} column was found, so ${consequence}.`,
    );
  }
  const diagnostics = findPlatform(platform)?.outOfScopeDiagnostics ?? 'account-level diagnostics';
  limitations.push(`${diagnostics}, and any metric not present in the file, are not estimated.`);

  return {
    summary: {
      campaigns: campaigns.length,
      impressions: account.impressions,
      clicks: account.clicks,
      cost: account.cost,
      conversions: account.conversions,
      conversionValue: account.conversionValue,
      ctr: account.ctr,
      averageCpc: account.cpc,
      cpm: account.cpm,
      conversionRate: account.conversionRate,
      cpa: account.cpa,
      roas: account.roas,
    },
    campaigns,
    findings: [],
    recognized: report.recognized,
    missing: report.missing,
    limitations,
    incompleteTotals: account.incompleteFields.map(String),
  };
}
