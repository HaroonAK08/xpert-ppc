/**
 * The canonical advertising data model.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 * ──────────────────────────────────────────────────────────────────────────
 * Until now the analysis engines consumed `ParsedReport` — a CSV-shaped type.
 * That coupling meant a second input source (an API, a historical store)
 * could not be added without either teaching every engine a new shape or
 * faking a CSV. This model is what an ADAPTER produces and what the pipeline
 * consumes, so the engines stop knowing where the numbers came from.
 *
 * It is deliberately thin. It wraps the existing types rather than restating
 * them, because a parallel schema that duplicates `MetricTotals` is one more
 * pair of lists to drift apart — the failure this codebase has already had
 * three times.
 *
 * HONEST SCOPE: the detection engine still reads `ParsedReport` directly, so
 * `dataset.report` is carried alongside the canonical campaigns. That is the
 * remaining coupling and it is recorded in KNOWN_LIMITATIONS.md rather than
 * hidden.
 */

import type { CampaignType, Market, MetricKey, Platform } from '../config';
import type { ParsedReport } from '../engines/parse-report';
import type { MetricTotals } from '../engines/metrics';

/* ---------------------------------------------------------------- *
 * Provenance
 * ---------------------------------------------------------------- */

/**
 * Where data can come from. Only `csv_upload` is implemented; the others are
 * declared so an adapter can be added without changing this union, and are
 * NOT accepted by any running code path.
 */
export const DATA_SOURCE_KINDS = ['csv_upload', 'google_ads_api', 'meta_marketing_api', 'historical_store'] as const;
export type DataSourceKind = (typeof DATA_SOURCE_KINDS)[number];

export type SourceProvenance = {
  kind: DataSourceKind;
  /** Adapter identity and version, e.g. `csv@1`. Travels into the report. */
  adapter: string;
  /** Filename, account id or table name — whatever identifies the input. */
  reference: string | null;
  ingestedAt: string;
  /**
   * Stable hash of the input bytes. Two analyses of the same bytes carry the
   * same fingerprint, which is what makes "reproducible" checkable rather
   * than merely claimed.
   */
  fingerprint: string;
};

/* ---------------------------------------------------------------- *
 * Ingestion outcome
 * ---------------------------------------------------------------- */

/**
 * What happened to the input, in counts.
 *
 * Separate from findings: these describe the FILE, not the account. A report
 * that cannot say how many rows it rejected is asking to be trusted about a
 * total it will not show the working for.
 */
export type IngestionReport = {
  rowsSeen: number;
  rowsAccepted: number;
  /** Totals/summary rows removed, with their names. */
  rowsDroppedAsTotals: number;
  droppedTotalsRows: string[];
  /** Rows kept but carrying at least one unreadable cell. */
  rowsFlagged: number;
  columnsRecognized: string[];
  columnsMissing: string[];
  delimiter: string;
  headers: string[];
  preamble: string[];
  issues: { code: string; message: string; campaigns?: string[] }[];
};

/* ---------------------------------------------------------------- *
 * Metrics with provenance
 * ---------------------------------------------------------------- */

/**
 * `observed` — read from the source. `derived` — computed from observed
 * values. `unavailable` — the source did not supply what was needed.
 *
 * The three are kept apart because a report must be able to say which of its
 * numbers it was given and which it worked out.
 */
export type MetricState = 'observed' | 'derived' | 'unavailable';

export type MetricValue = {
  metric: MetricKey | string;
  value: number | null;
  state: MetricState;
  /** The formula or column that produced it. */
  method: string;
};

/* ---------------------------------------------------------------- *
 * Entities
 * ---------------------------------------------------------------- */

export type CanonicalCampaign = {
  /** Platform id when the source supplies one. CSV exports usually do not. */
  id: string | null;
  name: string;
  platform: Platform;
  /** Null when the source does not state it. Never assumed from the platform. */
  campaignType: CampaignType | null;
  objective: string | null;
  status: string | null;
  /** Exactly what the source reported. Nulls preserved. */
  observed: MetricTotals;
  /** Computed from `observed` by the metrics engine. Never by anyone else. */
  derived: Record<MetricKey, number | null>;
  dateRange: { start: string; end: string } | null;
  /** Which source rows were summed into this campaign. */
  sourceRows: number;
};

export type CanonicalAccount = {
  id: string | null;
  name: string | null;
  platform: Platform;
  market: Market;
  /** ISO code, or null. Never inferred from the market. */
  currency: string | null;
  currencySource: 'user' | 'csv' | null;
  industry: string | null;
  subcategory: string | null;
  businessModel: string | null;
  reportingPeriod: { label: string | null; start: string | null; end: string | null; source: 'user' | 'csv' | 'unknown' };
  observed: MetricTotals;
  derived: Record<MetricKey, number | null>;
};

/**
 * One analysable dataset. The unit every adapter produces and the pipeline
 * consumes.
 */
export type AdDataset = {
  account: CanonicalAccount;
  campaigns: CanonicalCampaign[];
  provenance: SourceProvenance;
  ingestion: IngestionReport;
  /**
   * The CSV-shaped parse, carried for engines that still read it.
   * Present only for `csv_upload`; a future adapter will leave it undefined,
   * which is why every consumer must treat it as optional.
   */
  report?: ParsedReport;
};

/* ---------------------------------------------------------------- *
 * Reproducibility
 * ---------------------------------------------------------------- */

/**
 * Everything needed to explain why a report says what it says.
 *
 * Without this, "the grade changed" has no answer: the dataset, the rules,
 * the configuration or the input could each have moved, and nothing recorded
 * which.
 */
export type AnalysisStamp = {
  engineVersion: string;
  ruleRegistryVersion: string;
  benchmarkDatasetVersion: string;
  configVersion: string;
  analyzedAt: string;
  inputFingerprint: string;
  sourceAdapter: string;
};
