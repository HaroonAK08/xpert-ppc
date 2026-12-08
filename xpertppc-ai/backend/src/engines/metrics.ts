/**
 * THE calculation layer. Every metric in the product is computed here, once.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS
 * ──────────────────────────────────────────────────────────────────────────
 * The same arithmetic used to live in three places — `analyze.ts`,
 * `detection.ts` and `grading.ts` — each with its own copy of the summing,
 * its own hardcoded thresholds and its own idea of what a missing value
 * means. They agreed until they didn't: account CTR came out as 2.90% down
 * one path (a mean of campaign percentages) and 3.22% down another (clicks
 * over impressions), and one report showed both numbers for one account.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE TWO RULES
 * ──────────────────────────────────────────────────────────────────────────
 * 1. RATES ARE WEIGHTED. An account rate is computed from aggregated totals,
 *    never from an average of per-campaign rates. Averaging percentages gives
 *    a 100-impression campaign the same vote as a 10,000-impression one.
 *
 * 2. MISSING IS NOT ZERO. A metric the export did not contain is `null` and
 *    stays `null` through every operation here. Zero is a measurement; null
 *    is the absence of one, and a report that confuses them tells someone
 *    their conversion rate collapsed when their tracking column was simply
 *    not exported.
 */

import { METRIC_DEFINITIONS, type MetricKey } from '../config';

/** The five quantities an ads export actually measures. Everything else is derived. */
export type MetricTotals = {
  impressions: number | null;
  clicks: number | null;
  cost: number | null;
  conversions: number | null;
  conversionValue: number | null;
};

export type DerivedMetrics = Record<MetricKey, number | null>;

export type MetricSummary = MetricTotals &
  DerivedMetrics & {
    /**
     * Rows that contributed nothing to a given total because the cell was
     * blank or unreadable. A total built from 8 of 10 rows is still printed,
     * but the caller can say so rather than implying completeness.
     */
    incompleteFields: readonly (keyof MetricTotals)[];
    /** How many rows were aggregated. */
    rows: number;
  };

export const TOTAL_FIELDS = ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue'] as const;
export type TotalField = (typeof TOTAL_FIELDS)[number];

/**
 * A ratio, or null.
 *
 * Null when either side is unknown, and null when the denominator is zero.
 * Zero clicks does not make cost-per-click zero or infinite — it makes it
 * undefined, and undefined is a thing we are willing to print.
 */
export function rate(numerator: number | null, denominator: number | null, scale = 1): number | null {
  if (numerator === null || denominator === null) return null;
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null;
  if (denominator === 0) return null;
  const value = (numerator / denominator) * scale;
  return Number.isFinite(value) ? value : null;
}

/**
 * Sum one field across rows.
 *
 * All-null in ⇒ null out: the column was absent, and a total of 0 would be a
 * claim nobody made. Some-null in ⇒ the sum of what was there, with the gap
 * reported separately via `incompleteFields` so it can be disclosed.
 */
export function sumField(rows: readonly MetricTotals[], field: TotalField): { total: number | null; missing: number } {
  // Neumaier compensated summation, carrying the rounding error each step
  // loses and adding it back at the end.
  //
  // Plain `+=` accumulates in row order, and floating-point addition is not
  // associative:
  //   11256.00 + 10484.60 + 8190.30 = 29930.899999999998
  //    8190.30 + 10484.60 + 11256.00 = 29930.9
  //
  // That is not cosmetic. On a real three-campaign account the leader's share
  // of spend came out as 0.49999999999999994 in one row order and exactly 0.5
  // in another, which is either side of the concentration threshold — so
  // reordering the rows of one file added a finding. The analysis stamp
  // promises that identical input produces identical output, and this broke
  // that promise.
  let sum = 0;
  let compensation = 0;
  let seen = false;
  let missing = 0;

  for (const row of rows) {
    const value = row[field];
    if (value === null || value === undefined || !Number.isFinite(value)) {
      missing += 1;
      continue;
    }
    seen = true;
    const next = sum + value;
    // Whichever operand is larger keeps its precision; the smaller one is
    // where the lost low-order bits are, so that is the side we recover from.
    compensation += Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum;
    sum = next;
  }

  // All-null in ⇒ null out. The column was absent and a total of 0 would be a
  // claim nobody made.
  return { total: seen ? sum + compensation : null, missing };
}

/** Aggregate rows into one set of totals, preserving nulls. */
export function aggregate(rows: readonly MetricTotals[]): {
  totals: MetricTotals;
  incompleteFields: TotalField[];
} {
  const totals = {} as MetricTotals;
  const incompleteFields: TotalField[] = [];

  for (const field of TOTAL_FIELDS) {
    const { total, missing } = sumField(rows, field);
    totals[field] = total;
    // Only interesting when SOME rows had the field: all-missing is already
    // expressed by the null total.
    if (total !== null && missing > 0) incompleteFields.push(field);
  }

  return { totals, incompleteFields };
}

/**
 * Derive every rate from totals.
 *
 * The formulas are the ones written down in `config/metrics.ts`; this is the
 * only place they are evaluated.
 */
export function deriveMetrics(totals: MetricTotals): DerivedMetrics {
  return {
    ctr: rate(totals.clicks, totals.impressions, 100),
    cpc: rate(totals.cost, totals.clicks),
    cpm: rate(totals.cost, totals.impressions, 1000),
    conversionRate: rate(totals.conversions, totals.clicks, 100),
    cpa: rate(totals.cost, totals.conversions),
    roas: rate(totals.conversionValue, totals.cost),
  };
}

/** Totals plus every derived rate, in one object. */
export function summarize(rows: readonly MetricTotals[]): MetricSummary {
  const { totals, incompleteFields } = aggregate(rows);
  return { ...totals, ...deriveMetrics(totals), incompleteFields, rows: rows.length };
}

/**
 * Share of a total, 0–1, or null.
 *
 * Clamped at zero because a negative cost — which real exports do contain as
 * credits and adjustments — otherwise produces shares above 100% or below
 * nothing, and a headline reading "takes 200% of account spend" is arithmetic
 * reported as a finding.
 */
export function share(part: number | null, whole: number | null): number | null {
  if (part === null || whole === null) return null;
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  const value = part / whole;
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

/**
 * Signed percentage difference from a reference. Direction is NOT applied —
 * whether the sign is good news depends on the metric, and only
 * `METRIC_DIRECTION` decides that.
 */
export function differencePct(actual: number | null, reference: number | null): number | null {
  if (actual === null || reference === null) return null;
  if (!Number.isFinite(actual) || !Number.isFinite(reference) || reference === 0) return null;
  const value = ((actual - reference) / reference) * 100;
  return Number.isFinite(value) ? value : null;
}

/**
 * Recompute a reference EXCLUDING one row.
 *
 * Needed because "below the rest of this account" has to mean the rest of it.
 * Comparing a campaign against an average it is itself inside makes the
 * biggest campaign nearly impossible to flag — the one case where flagging
 * matters most — and makes the sentence false in every case.
 */
export function summarizeExcluding(rows: readonly MetricTotals[], excludeIndex: number): MetricSummary {
  return summarize(rows.filter((_row, index) => index !== excludeIndex));
}

/** Rounded for display. Null stays null; nothing becomes a dash here. */
export function round(value: number | null, decimals = 2): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** The unit a metric is printed in, from the registry. */
export function formatMetric(metric: MetricKey, value: number | null, currency: string | null): string {
  if (value === null) return 'not available';
  const definition = METRIC_DEFINITIONS.find((entry) => entry.id === metric);
  const rounded = (round(value, 2) as number).toFixed(2);
  if (!definition) return rounded;
  if (definition.unit === 'percent') return `${rounded}%`;
  if (definition.unit === 'ratio') return `${rounded}x`;
  return currency ? `${rounded} ${currency}` : rounded;
}
