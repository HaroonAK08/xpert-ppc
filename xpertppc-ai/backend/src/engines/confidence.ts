/**
 * Confidence and coverage, reported as SEPARATE dimensions.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 * ──────────────────────────────────────────────────────────────────────────
 * The report used to answer "how much do we know?" with one number:
 * `grade.coverage`. That figure is correct about what it measures — the share
 * of the grade's weight that could be scored — and it was being read as an
 * answer to four other questions it cannot answer:
 *
 *   1. the file was missing a column          → re-export with that column
 *   2. the column was there, values unreadable → fix the export's formatting
 *   3. the metric was fine, no benchmark exists → nothing the advertiser can do
 *   4. the finding rests on a heuristic         → supply better data to confirm
 *
 * A user told "55% coverage" cannot tell which happened, and the four have
 * completely different remedies. One of them is not even about their account.
 *
 * So each dimension below is computed independently, from its own inputs, and
 * reported with its own plain-words explanation. They are NEVER averaged into
 * a single percentage — a blended index would recreate exactly the figure this
 * module exists to take apart, and it would do it with weights nobody can
 * defend.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE THREE RULES
 * ──────────────────────────────────────────────────────────────────────────
 * 1. Missing is not zero. A dimension that could not be measured reports
 *    `value: null` and state `unmeasurable`. That is a different fact from
 *    `value: 0` / state `none`, which means we measured and found nothing.
 *
 * 2. Unavailable is not bad. A benchmark that does not exist for a market is
 *    a fact about published research, not about the advertiser. It is reported
 *    as its own dimension so it cannot be mistaken for weak performance.
 *
 * 3. Every value is a stated ratio of two counts that travel with it
 *    (`counted` / `applicable`), or it is null. There is no weighted formula
 *    here, because a weighted formula would look precise and be arbitrary. A
 *    heuristic is never promoted to high confidence to fill a gap.
 *
 * All arithmetic goes through `metrics.ts`. This file does none of its own.
 */

import {
  CONFIDENCE_LEVELS,
  type BenchmarkComparison,
  type Confidence,
  type Finding,
} from '../contracts/audit';
import {
  METRIC_DEFINITIONS,
  METRIC_LABELS,
  findMarket,
  findMetric,
  type Market,
  type MetricKey,
  type Platform,
} from '../config';
import { rate, round } from './metrics';
import type { Analysis } from './analyze';
import type { ParseIssue, ParseIssueCode, ParsedReport, ReportColumn } from './parse-report';

/* ---------------------------------------------------------------- *
 * The dimensions
 * ---------------------------------------------------------------- */

/**
 * The six questions, in the order a reader should meet them: can we read the
 * file, can we trust what we read, can we compute from it, can we compare it,
 * how strong are the conclusions, and can we see a direction over time.
 */
export const CONFIDENCE_DIMENSIONS = [
  'data_completeness',
  'data_validity',
  'metric_coverage',
  'benchmark_coverage',
  'evidence_confidence',
  'historical_confidence',
] as const;
export type ConfidenceDimensionId = (typeof CONFIDENCE_DIMENSIONS)[number];

/**
 * How much of what a dimension counts is actually there.
 *
 * `unmeasurable` is the load-bearing one. It is NOT the bottom of the scale —
 * it sits off the scale entirely, because "we could not ask the question" and
 * "we asked and the answer was none" lead to different advice.
 */
export const DIMENSION_STATES = ['complete', 'partial', 'none', 'unmeasurable'] as const;
export type DimensionState = (typeof DIMENSION_STATES)[number];

export type DimensionReport = {
  dimension: ConfidenceDimensionId;
  label: string;
  /**
   * What the ratio literally counts, written so a reader can recompute it.
   * Published rather than described in prose so no consumer has to guess what
   * "68%" was 68% of.
   */
  definition: string;
  /**
   * `counted / applicable`, 0-1, rounded to four places. Null when the
   * dimension could not be measured at all — never 0 as a stand-in.
   */
  value: number | null;
  /** Numerator of `value`. */
  counted: number;
  /** Denominator of `value`. Zero means there was nothing to count. */
  applicable: number;
  state: DimensionState;
  /** Plain words a business owner can act on. Never jargon, never a formula. */
  explanation: string;
  /**
   * What the user (or we) would have to supply for this dimension to improve.
   * Null when nothing they can do would change it — which is itself the most
   * useful thing to tell someone whose market has no benchmarks.
   */
  remedy: string | null;
  /** The specific things counted as absent, named. Empty when nothing is. */
  detail: string[];
  /**
   * Sub-counts that do not belong in the ratio but matter to the reader, e.g.
   * how many findings sat at each confidence level. Empty for most dimensions.
   */
  breakdown: Record<string, number>;
  /**
   * Problems that are real but cannot be expressed as a share of anything —
   * a conflicting currency declaration, a suspect encoding. They are listed
   * rather than folded into the number, because folding them in would invent
   * a denominator.
   */
  caveats: string[];
};

/* ---------------------------------------------------------------- *
 * The overall state
 * ---------------------------------------------------------------- */

/**
 * The qualitative answer to "what can this report actually offer?".
 *
 * Qualitative on purpose. The whole point of the module is that there is no
 * honest single percentage; a word from a documented, closed set is the
 * strongest summary the dimensions can support.
 */
export const ANALYSIS_STATES = [
  'analysis_available',
  'partial_analysis',
  'benchmark_unavailable',
  'insufficient_data',
  'invalid_input',
] as const;
export type AnalysisState = (typeof ANALYSIS_STATES)[number];

export const ANALYSIS_STATE_LABELS: Record<AnalysisState, string> = {
  analysis_available: 'Analysis available',
  partial_analysis: 'Partial analysis',
  benchmark_unavailable: 'Your figures only — no industry comparison',
  insufficient_data: 'Not enough data to analyse',
  invalid_input: 'The file cannot be read reliably',
};

/**
 * Every cutoff the state mapping uses, in one table.
 *
 * Same reason the scoring model publishes its weights: a cutoff buried in an
 * `if` can neither be printed for the user nor tested at its edge.
 */
export const STATE_THRESHOLDS = {
  /**
   * Below this share of readable value cells, the numbers are not worth
   * analysing. Half the cells unreadable is not a weak account; it is a
   * broken export, and saying so is the only useful response.
   */
  minValidity: 0.5,
  /** Below this share of the columns we read, the file is not an export of an ad account. */
  minCompleteness: 0.5,
  /** Below this share of applicable metrics, there is too little to say anything. */
  minMetricCoverage: 0.4,
  /**
   * At or above this share of applicable metrics, the account's own figures
   * are considered fully calculated — so if benchmarks are then absent, the
   * gap is the market's and should be named as such.
   */
  fullMetricCoverage: 0.8,
  /**
   * Below this share of calculated metrics benchmarked, there is no usable
   * comparison layer. Half is the line because a single matched metric out of
   * six does not make an industry comparison.
   */
  minBenchmarkCoverage: 0.5,
  /** Anything short of every dimension at its ceiling is a partial analysis. */
  complete: 1,
} as const;

/** How a condition compares a dimension's value to a threshold. */
export type StateTest = 'below' | 'at_least' | 'unmeasurable';

export type StateCondition = {
  dimension: ConfidenceDimensionId;
  test: StateTest;
  /** Required for `below` and `at_least`, omitted for `unmeasurable`. */
  threshold?: number;
};

export type StateRule = {
  /** Stable id, so a report can say which rule decided and a test can target it. */
  id: string;
  state: AnalysisState;
  /** ALL conditions must hold. An either/or is written as two rules, not an `||`. */
  conditions: readonly StateCondition[];
  /** Printed to the user when this rule decides. */
  explanation: string;
};

/**
 * The mapping from dimensions to a state, as an ordered table.
 *
 * Deliberately data rather than a chain of `if`s: the chain could not be
 * printed, could not be tested rule by rule, and nothing stopped a later
 * branch shadowing an earlier one without anybody noticing.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * HOW IT IS EVALUATED
 * ──────────────────────────────────────────────────────────────────────────
 * Rules are tried in order and the FIRST whose every condition holds decides.
 * The last rule has no conditions and is therefore the catch-all.
 *
 * A null value satisfies neither `below` nor `at_least`. That is rule 1 of the
 * module restated at the mapping layer: a dimension we could not measure must
 * not be read as a failing one, and `below 0.5` on a null would do exactly
 * that. Use `unmeasurable` when absence is what a rule means to test.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * PRECEDENCE, AND WHY
 * ──────────────────────────────────────────────────────────────────────────
 *   invalid_input  >  insufficient_data  >  benchmark_unavailable
 *                  >  partial_analysis   >  analysis_available
 *
 * The first two are reasons not to trust, or not to attempt, the analysis at
 * all, so they outrank anything about what the analysis then found.
 *
 * Between the remaining three the order is by SPECIFICITY, not severity.
 * `benchmark_unavailable` names exactly which layer is gone and says nothing
 * in the user's export can bring it back; `partial_analysis` only says
 * "something is incomplete" and leaves them to work out what. So a report
 * whose own figures came out intact and whose market has no published research
 * says that, and the smaller gaps — a handful of unreadable cells, one metric
 * short — stay with the dimensions that measure them, which report them in
 * full either way. The state is a headline, never the whole answer.
 *
 * `historical_confidence` appears in NO rule. It is always unmeasurable from a
 * single snapshot, so a rule reading it would pin every report that has ever
 * run to the same state and the mapping would carry no information at all.
 * It is still reported — see HISTORICAL_DIMENSION below.
 */
export const ANALYSIS_STATE_RULES: readonly StateRule[] = [
  {
    id: 'validity_below_floor',
    state: 'invalid_input',
    conditions: [{ dimension: 'data_validity', test: 'below', threshold: STATE_THRESHOLDS.minValidity }],
    explanation:
      'Too many of the values in this file could not be read as written, or contradict each other. Anything calculated from them would be a statement about a broken export rather than about the account.',
  },
  {
    id: 'completeness_below_floor',
    state: 'insufficient_data',
    conditions: [{ dimension: 'data_completeness', test: 'below', threshold: STATE_THRESHOLDS.minCompleteness }],
    explanation:
      'The export is missing most of the columns an analysis needs. Re-exporting with the missing columns selected is the whole fix.',
  },
  {
    id: 'metric_coverage_below_floor',
    state: 'insufficient_data',
    conditions: [{ dimension: 'metric_coverage', test: 'below', threshold: STATE_THRESHOLDS.minMetricCoverage }],
    explanation:
      'Too few of the metrics that apply to this platform could be calculated from the file to support an analysis.',
  },
  {
    id: 'no_benchmarks_for_calculated_metrics',
    state: 'benchmark_unavailable',
    conditions: [
      { dimension: 'metric_coverage', test: 'at_least', threshold: STATE_THRESHOLDS.fullMetricCoverage },
      { dimension: 'benchmark_coverage', test: 'below', threshold: STATE_THRESHOLDS.minBenchmarkCoverage },
    ],
    explanation:
      'Your own figures calculated normally. What is missing is an outside figure to compare them against, which is a gap in published research for this market, platform and industry — not a gap in your account and not something your export can fix.',
  },
  {
    id: 'metric_coverage_incomplete',
    state: 'partial_analysis',
    conditions: [{ dimension: 'metric_coverage', test: 'below', threshold: STATE_THRESHOLDS.complete }],
    explanation:
      'Some of the metrics that apply to this platform could not be calculated from the file. Everything else in the report is unaffected.',
  },
  {
    id: 'benchmark_coverage_incomplete',
    state: 'partial_analysis',
    conditions: [{ dimension: 'benchmark_coverage', test: 'below', threshold: STATE_THRESHOLDS.complete }],
    explanation:
      'Some of your calculated metrics have an industry benchmark to sit against and some do not. The ones without are shown as your own figure, with nothing claimed about how it compares.',
  },
  {
    id: 'validity_imperfect',
    state: 'partial_analysis',
    conditions: [{ dimension: 'data_validity', test: 'below', threshold: STATE_THRESHOLDS.complete }],
    explanation:
      'Some values in the file could not be read as written, or contradict each other. They were left out rather than guessed at, so the totals they would have joined are built from the rest.',
  },
  {
    id: 'completeness_imperfect',
    state: 'partial_analysis',
    conditions: [{ dimension: 'data_completeness', test: 'below', threshold: STATE_THRESHOLDS.complete }],
    explanation: 'The export is missing some of the columns an analysis reads.',
  },
  {
    id: 'all_dimensions_complete',
    state: 'analysis_available',
    conditions: [],
    explanation:
      'The export carried everything the analysis reads, the values were readable, every applicable metric was calculated, and each one had a benchmark to compare against.',
  },
];

/* ---------------------------------------------------------------- *
 * Applicability — what SHOULD have been there
 * ---------------------------------------------------------------- */

/**
 * The metrics that mean something on this platform.
 *
 * Read off the registry's `platformDefinition`, which is the existing record
 * of what a metric means where. A metric with no definition for a platform is
 * not applicable to it and must leave the denominator entirely — counting it
 * as uncovered would report an advertiser as missing a number that does not
 * exist on their platform.
 *
 * Today every metric is defined for both platforms, so this returns all six
 * either way. It is written as a lookup rather than a constant so that the day
 * the registry draws a distinction, coverage follows it without this file
 * being touched.
 */
export function applicableMetrics(platform: Platform): MetricKey[] {
  return METRIC_DEFINITIONS.filter((definition) => {
    const meaning = definition.platformDefinition[platform];
    return typeof meaning === 'string' && meaning.trim() !== '';
  }).map((definition) => definition.id);
}

/** Columns that hold a number. The only ones a validity ratio can be about. */
const VALUE_COLUMNS: readonly ReportColumn[] = [
  'impressions',
  'clicks',
  'cost',
  'conversions',
  'conversionValue',
  'reach',
  'frequency',
];

/** The identifying column. Without it there are no campaigns, only rows. */
const IDENTITY_COLUMN: ReportColumn = 'campaign';

/**
 * The columns an analysis actually reads, derived from the metric registry.
 *
 * Built from the numerator and denominator of every applicable metric rather
 * than written out again here, so the required set cannot drift from the
 * formulas. `adSet`, `ad`, `reach` and `frequency` are deliberately absent:
 * nothing in the metric set or the grade consumes them, and reporting a file
 * as incomplete for omitting something we never asked for would send the user
 * to re-export for no reason.
 */
export function requiredColumns(platform: Platform): ReportColumn[] {
  const columns = new Set<ReportColumn>([IDENTITY_COLUMN]);
  for (const metric of applicableMetrics(platform)) {
    for (const column of metricInputColumns(metric)) columns.add(column);
  }
  return [...columns];
}

/** The two columns a metric divides, as export columns. */
function metricInputColumns(metric: MetricKey): ReportColumn[] {
  const definition = findMetric(metric);
  if (!definition) return [];
  return [definition.numerator, definition.denominator].filter((name): name is ReportColumn =>
    (VALUE_COLUMNS as readonly string[]).includes(name),
  );
}

/** Where each metric lands on the analysis summary. `cpc` is `averageCpc` there. */
const SUMMARY_FIELD: Record<MetricKey, keyof Analysis['summary']> = {
  ctr: 'ctr',
  cpc: 'averageCpc',
  cpm: 'cpm',
  conversionRate: 'conversionRate',
  cpa: 'cpa',
  roas: 'roas',
};

/** Export-column names in the words the user's export uses. */
const COLUMN_LABELS: Record<ReportColumn, string> = {
  campaign: 'campaign name',
  adSet: 'ad set / ad group',
  ad: 'ad name',
  impressions: 'impressions',
  clicks: 'clicks',
  cost: 'cost',
  conversions: 'conversions',
  conversionValue: 'conversion value',
  reach: 'reach',
  frequency: 'frequency',
};

function columnLabel(column: ReportColumn): string {
  return COLUMN_LABELS[column] ?? column;
}

/* ---------------------------------------------------------------- *
 * Shared construction
 * ---------------------------------------------------------------- */

/** 0-1 at four places, matching the precision the grade publishes coverage at. */
function ratioOf(counted: number, applicable: number): number | null {
  if (applicable <= 0) return null;
  return round(rate(counted, applicable) ?? 0, 4);
}

/**
 * State from the two counts, never from a cutoff.
 *
 * `applicable === 0` is `unmeasurable`, not `none`: there was no question to
 * ask. This is the one place the distinction is made, so no dimension can
 * quietly make it differently.
 */
function stateOf(counted: number, applicable: number, measurable = true): DimensionState {
  if (!measurable || applicable <= 0) return 'unmeasurable';
  if (counted >= applicable) return 'complete';
  if (counted <= 0) return 'none';
  return 'partial';
}

/* ---------------------------------------------------------------- *
 * 1 — Data completeness: were the columns there?
 * ---------------------------------------------------------------- */

const COMPLETENESS_DEFINITION =
  'The share of the export columns the analysis reads that were present in the uploaded file. Counts columns, not values.';

export function assessDataCompleteness(
  report: ParsedReport | null | undefined,
  platform: Platform,
): DimensionReport {
  const required = requiredColumns(platform);

  // A non-CSV source has no column list to inspect. That is unmeasurable, and
  // claiming 0% would tell an API-sourced account its export was empty.
  if (!report) {
    return {
      dimension: 'data_completeness',
      label: 'Data completeness',
      definition: COMPLETENESS_DEFINITION,
      value: null,
      counted: 0,
      applicable: 0,
      state: 'unmeasurable',
      explanation:
        'This analysis did not come from an uploaded file, so there is no column list to check for completeness.',
      remedy: null,
      detail: [],
      breakdown: {},
      caveats: [],
    };
  }

  const recognized = new Set<ReportColumn>(report.recognized);
  const present = required.filter((column) => recognized.has(column));
  const absent = required.filter((column) => !recognized.has(column));

  return {
    dimension: 'data_completeness',
    label: 'Data completeness',
    definition: COMPLETENESS_DEFINITION,
    value: ratioOf(present.length, required.length),
    counted: present.length,
    applicable: required.length,
    state: stateOf(present.length, required.length),
    explanation:
      absent.length === 0
        ? `Your export carried all ${required.length} of the columns this analysis reads.`
        : `Your export carried ${present.length} of the ${required.length} columns this analysis reads. Missing: ${absent
            .map(columnLabel)
            .join(', ')}. A missing column is not a result of zero — it means that part of the account was never in the file.`,
    remedy:
      absent.length === 0
        ? null
        : `Re-export from your ads platform with ${absent.map(columnLabel).join(', ')} added to the selected columns.`,
    detail: absent.map((column) => `${columnLabel(column)} column absent from the export`),
    breakdown: {},
    caveats: [],
  };
}

/* ---------------------------------------------------------------- *
 * 2 — Data validity: were the values readable and self-consistent?
 * ---------------------------------------------------------------- */

const VALIDITY_DEFINITION =
  'The share of the value cells the file offered — rows × numeric columns present — that were read exactly as written and do not contradict another cell in the same row. Cells left blank because they were unreadable or ambiguous, and cells caught in an impossible relationship, are the ones subtracted.';

/**
 * Issue codes that say something about the VALUES.
 *
 * The codes left out — `totals_row_dropped`, `preamble_skipped`,
 * `duplicate_header` — describe the file's shape and were handled by the
 * parser. A totals row that was correctly removed is the parser working, not
 * a reason to tell the user their data is suspect.
 */
const VALIDITY_ISSUE_CODES: readonly ParseIssueCode[] = [
  'invalid_numeric_values',
  'ambiguous_number',
  'clicks_exceed_impressions',
  'conversions_exceed_clicks',
  'negative_counts',
  'currency_conflict',
  'encoding_suspect',
];

/** Issues the parser counts in CELLS. Their `count` subtracts directly. */
const UNREADABLE_CELL_CODES: readonly ParseIssueCode[] = ['invalid_numeric_values', 'ambiguous_number'];

/**
 * Which cells each impossible relationship implicates.
 *
 * Both sides are counted because the parser cannot tell which one is wrong:
 * `clicks > impressions` is either an inflated clicks column or a truncated
 * impressions column, and picking one would be a guess printed as a fact.
 */
const CONTRADICTION_COLUMNS: Partial<Record<ParseIssueCode, readonly ReportColumn[]>> = {
  clicks_exceed_impressions: ['clicks', 'impressions'],
  conversions_exceed_clicks: ['conversions', 'clicks'],
  negative_counts: ['impressions', 'clicks', 'conversions'],
};

/**
 * Issues with no denominator at all.
 *
 * A conflicting currency declaration affects every money figure in the file
 * and none of them more than another; there is no share of cells it is. It is
 * reported as a caveat and caps the state at `partial`, rather than being
 * folded into a ratio by inventing a count for it.
 */
const FILE_LEVEL_CODES: readonly ParseIssueCode[] = ['currency_conflict', 'encoding_suspect'];

function issuesOfCode(issues: readonly ParseIssue[], codes: readonly ParseIssueCode[]): ParseIssue[] {
  return issues.filter((issue) => codes.includes(issue.code));
}

export function assessDataValidity(report: ParsedReport | null | undefined): DimensionReport {
  const base = {
    dimension: 'data_validity' as const,
    label: 'Data validity',
    definition: VALIDITY_DEFINITION,
  };

  if (!report) {
    return {
      ...base,
      value: null,
      counted: 0,
      applicable: 0,
      state: 'unmeasurable',
      explanation:
        'This analysis did not come from an uploaded file, so there are no raw cells to check for readability.',
      remedy: null,
      detail: [],
      breakdown: {},
      caveats: [],
    };
  }

  const valueColumns = report.recognized.filter((column) => VALUE_COLUMNS.includes(column));
  const offered = report.rows.length * valueColumns.length;

  if (offered === 0) {
    return {
      ...base,
      value: null,
      counted: 0,
      applicable: 0,
      state: 'unmeasurable',
      explanation:
        'The file carried no numeric columns, so there were no values to judge. That is a completeness problem, not a validity one — see data completeness.',
      remedy: null,
      detail: [],
      breakdown: {},
      caveats: [],
    };
  }

  const relevant = issuesOfCode(report.issues, VALIDITY_ISSUE_CODES);

  const unreadableIssues = issuesOfCode(relevant, UNREADABLE_CELL_CODES);
  const unreadableCells = unreadableIssues.reduce((total, issue) => total + (issue.count ?? 0), 0);

  // A Set, because one row can trip two contradictions and a cell counted
  // twice would push the ratio below what actually happened.
  const suspectCells = new Set<string>();
  const contradictions: string[] = [];
  for (const issue of relevant) {
    const columns = CONTRADICTION_COLUMNS[issue.code];
    if (!columns) continue;
    const named = new Set(issue.campaigns ?? []);
    let rowsHit = 0;
    report.rows.forEach((row, index) => {
      if (!named.has(row.name)) return;
      rowsHit += 1;
      for (const column of columns) {
        if (valueColumns.includes(column)) suspectCells.add(`${index}:${column}`);
      }
    });
    if (rowsHit > 0) contradictions.push(`${issue.message} Affected campaigns: ${[...named].join(', ')}.`);
  }

  const fileLevel = issuesOfCode(relevant, FILE_LEVEL_CODES);
  const unusable = Math.min(offered, unreadableCells + suspectCells.size);
  const sound = Math.max(0, offered - unusable);

  // A file-level issue has no cell count, so it cannot move the ratio. It must
  // still stop the dimension reporting `complete`, or a file that names two
  // currencies would be published as perfectly valid.
  const rawState = stateOf(sound, offered);
  const state: DimensionState = rawState === 'complete' && fileLevel.length > 0 ? 'partial' : rawState;

  const detail: string[] = [];
  for (const issue of unreadableIssues) detail.push(issue.message);
  detail.push(...contradictions);

  return {
    ...base,
    value: ratioOf(sound, offered),
    counted: sound,
    applicable: offered,
    state,
    explanation:
      unusable > 0
        ? `${sound} of the ${offered} value cells in your export were usable. ${unusable} were left out because they could not be read as written, or because they contradict another figure in the same row. Nothing was guessed to fill the gap, so the totals are built from the cells that were sound.`
        : fileLevel.length > 0
          // Every cell read cleanly and the file is still not sound. Saying
          // "0 cells were left out" here would read as an all-clear over the
          // top of a problem that has no cell count to be expressed in.
          ? `All ${offered} value cells in your export were read exactly as written, but the file carries a problem that affects them as a group rather than one at a time. See below.`
          : `All ${offered} value cells in your export were read exactly as written, with no impossible relationships between them.`,
    remedy:
      unusable === 0 && fileLevel.length === 0
        ? null
        : 'Re-export with plain numbers — no thousands separators, no currency symbols inside the cells, one currency per file — and check the rows named below against your platform.',
    detail,
    breakdown: {
      unreadable_cells: unreadableCells,
      contradictory_cells: suspectCells.size,
      value_columns: valueColumns.length,
      rows: report.rows.length,
    },
    caveats: fileLevel.map((issue) => issue.message),
  };
}

/* ---------------------------------------------------------------- *
 * 3 — Metric coverage: which applicable metrics came out?
 * ---------------------------------------------------------------- */

const METRIC_COVERAGE_DEFINITION =
  'The share of the metrics that apply to this platform that could actually be calculated from the file. A metric that does not apply to the platform is not in the denominator at all.';

export function assessMetricCoverage(
  analysis: Analysis,
  platform: Platform,
  report?: ParsedReport | null,
): DimensionReport {
  const applicable = applicableMetrics(platform);
  const recognized = new Set<ReportColumn>(report?.recognized ?? []);

  const calculated: MetricKey[] = [];
  const detail: string[] = [];

  for (const metric of applicable) {
    const field = SUMMARY_FIELD[metric];
    const value = analysis.summary[field];
    if (typeof value === 'number' && Number.isFinite(value)) {
      calculated.push(metric);
      continue;
    }

    // Say which input was missing, not just that the metric was. "Return on ad
    // spend unavailable" sends nobody anywhere; "no conversion value column"
    // is a setting they can change.
    const inputs = metricInputColumns(metric);
    const absent = report ? inputs.filter((column) => !recognized.has(column)) : [];
    detail.push(
      absent.length > 0
        ? `${METRIC_LABELS[metric]} could not be calculated: the export has no ${absent.map(columnLabel).join(' or ')} column.`
        : `${METRIC_LABELS[metric]} could not be calculated: the columns it needs were present but held no usable total.`,
    );
  }

  const uncovered = applicable.length - calculated.length;

  return {
    dimension: 'metric_coverage',
    label: 'Metric coverage',
    definition: METRIC_COVERAGE_DEFINITION,
    value: ratioOf(calculated.length, applicable.length),
    counted: calculated.length,
    applicable: applicable.length,
    state: stateOf(calculated.length, applicable.length),
    explanation:
      uncovered === 0
        ? `All ${applicable.length} metrics that apply to this platform were calculated from your file: ${calculated
            .map((metric) => METRIC_LABELS[metric].toLowerCase())
            .join(', ')}.`
        : `${calculated.length} of the ${applicable.length} metrics that apply to this platform were calculated. The remaining ${uncovered} are listed below with the column each one needed.`,
    remedy: uncovered === 0 ? null : 'Re-export with the columns named below so the remaining metrics can be calculated.',
    detail,
    breakdown: {
      calculated: calculated.length,
      not_calculable: uncovered,
    },
    caveats: [],
  };
}

/* ---------------------------------------------------------------- *
 * 4 — Benchmark coverage: is there anything to compare against?
 * ---------------------------------------------------------------- */

const BENCHMARK_COVERAGE_DEFINITION =
  'The share of the metrics that WERE calculated which also have a matched, currency-compatible benchmark. The denominator is the calculated metrics, not all of them, so a metric the file could not produce is not counted twice.';

/** Why a comparison is absent, in the user's words rather than the engine's. */
const UNAVAILABLE_REASONS: Record<
  Extract<BenchmarkComparison, { available: false }>['reason'],
  string
> = {
  no_benchmark_for_market: 'no benchmark has been published for this market that meets our evidence bar',
  no_benchmark_for_industry: 'no benchmark has been published for this industry on this platform',
  no_benchmark_for_metric: 'no benchmark has been published for this metric',
  metric_unavailable: 'the metric itself could not be calculated from the file',
  currency_unknown: 'the export never stated which currency its cost figures are in',
  currency_mismatch: 'the benchmark is quoted in a different currency, and we do not convert between them',
};

export function assessBenchmarkCoverage(
  analysis: Analysis,
  comparisons: readonly BenchmarkComparison[],
  platform: Platform,
  market?: Market | null,
): DimensionReport {
  const calculated = applicableMetrics(platform).filter((metric) => {
    const value = analysis.summary[SUMMARY_FIELD[metric]];
    return typeof value === 'number' && Number.isFinite(value);
  });

  const base = {
    dimension: 'benchmark_coverage' as const,
    label: 'Benchmark coverage',
    definition: BENCHMARK_COVERAGE_DEFINITION,
  };

  const marketDefinition = market ? findMarket(market) : null;

  if (calculated.length === 0) {
    // Not "no benchmarks". There is nothing to benchmark, which is a metric
    // coverage problem; reporting 0% here would blame the market for it.
    return {
      ...base,
      value: null,
      counted: 0,
      applicable: 0,
      state: 'unmeasurable',
      explanation:
        'No metric could be calculated from this file, so there is nothing to compare against a benchmark. This is not a gap in the benchmark data — see metric coverage.',
      remedy: null,
      detail: [],
      breakdown: {},
      caveats: [],
    };
  }

  const matched: MetricKey[] = [];
  let verified = 0;
  let indicative = 0;
  const detail: string[] = [];

  for (const metric of calculated) {
    const available = comparisons.find(
      (comparison): comparison is Extract<BenchmarkComparison, { available: true }> =>
        comparison.available && comparison.metric === metric,
    );
    if (available) {
      matched.push(metric);
      if (available.source.confidence === 'verified') verified += 1;
      else if (available.source.confidence === 'indicative') indicative += 1;
      continue;
    }

    const refused = comparisons.find(
      (comparison): comparison is Extract<BenchmarkComparison, { available: false }> =>
        !comparison.available && comparison.metric === metric,
    );
    detail.push(
      `${METRIC_LABELS[metric]}: ${
        refused ? UNAVAILABLE_REASONS[refused.reason] : 'no benchmark comparison was attempted for this metric'
      }.`,
    );
  }

  const state = stateOf(matched.length, calculated.length);

  return {
    ...base,
    value: ratioOf(matched.length, calculated.length),
    counted: matched.length,
    applicable: calculated.length,
    state,
    explanation:
      state === 'none'
        ? `Your ${calculated.length} calculated metrics are all present and correct — none of them has a published industry benchmark to sit against. ${
            marketDefinition?.unavailableReason ??
            'No benchmark meeting our evidence bar exists for this market, platform and industry.'
          } This says nothing about how the account is performing, and it is not something your export can fix.`
        : state === 'complete'
          ? `All ${calculated.length} of your calculated metrics have a matched industry benchmark.`
          : `${matched.length} of your ${calculated.length} calculated metrics have a matched industry benchmark. The rest are shown as your own figure with nothing claimed about how they compare.`,
    // Named as having no user remedy on purpose. Sending someone to re-export
    // because a research gap exists in their market wastes their afternoon.
    remedy:
      state === 'complete'
        ? null
        : 'Nothing in your export changes this. Selecting a more specific industry can sometimes reach a closer benchmark; otherwise the comparison stays unavailable until research for this market is published.',
    detail,
    breakdown: {
      matched: matched.length,
      /** Only `verified` sources are allowed to move the grade. See SCORING_CONFIDENCES. */
      verified,
      indicative,
      unmatched: calculated.length - matched.length,
    },
    caveats:
      indicative > 0
        ? [
            `${indicative} matched benchmark(s) are indicative rather than verified. They are shown for context and are excluded from the grade.`,
          ]
        : [],
  };
}

/* ---------------------------------------------------------------- *
 * 5 — Evidence confidence: how strong are the findings?
 * ---------------------------------------------------------------- */

const EVIDENCE_DEFINITION =
  'The share of findings whose OBSERVATION is directly supported by the data — a figure read from the file or a relationship that cannot be otherwise. It is evidence strength alone. Whether a benchmark existed to compare against, and whether any cause was identified, are separate judgements and neither of them lowers this number. A finding with no recorded level is counted in the denominator and not in the numerator, because an unlabelled finding has not earned a claim either way.';

/**
 * What this dimension reads, and why it is not three things averaged.
 *
 * `Finding.confidence` means EVIDENCE STRENGTH and nothing else — the data's
 * support for the observation itself. The benchmark and causal judgements live
 * on `confidenceBasis` beside it, and this dimension ignores both on purpose.
 *
 * It has to. A report once said "0 of 7 findings rest on high-confidence
 * evidence" about an account where every finding was exact arithmetic on
 * complete data. The arithmetic was certain; what was uncertain was whether
 * the THRESHOLD that called it a problem was the right line, and what had
 * CAUSED it. Folding those two into this number told the reader we doubted our
 * own division. A missing benchmark is a limit on what we can compare against,
 * not a reason to distrust a sum.
 *
 * `confidenceBasis.evidence` is read in preference to `confidence` when it is
 * present, because it is the field that says precisely this and cannot be
 * mistaken for a blend. When it is absent — rules are still being taught to
 * record it — `confidence` carries the same meaning under its own definition,
 * so the fallback loses nothing. A finding carrying neither stays unlabelled.
 */
export type EvidenceLevel = Confidence | 'insufficient_data' | 'unlabelled';

export function evidenceLevelOf(finding: Finding): EvidenceLevel {
  const basis = finding.confidenceBasis?.evidence;
  if (basis === 'insufficient_data') return 'insufficient_data';
  if (basis && (CONFIDENCE_LEVELS as readonly string[]).includes(basis)) return basis;

  const level = finding.confidence;
  if (level && (CONFIDENCE_LEVELS as readonly string[]).includes(level)) return level;
  return 'unlabelled';
}

/**
 * A finding whose benchmark dimension is `not_applicable`.
 *
 * Counted and named so that "no benchmark was involved" is visible as the
 * neutral fact it is. These are the findings most at risk of being read as
 * weak — an internal comparison with nothing published behind it — and they
 * are exactly the ones whose evidence is usually strongest, because an
 * internal comparison is arithmetic on the user's own file.
 */
function usedNoBenchmark(finding: Finding): boolean {
  return finding.confidenceBasis?.benchmark === 'not_applicable';
}

export function assessEvidenceConfidence(findings: readonly Finding[]): DimensionReport {
  const base = {
    dimension: 'evidence_confidence' as const,
    label: 'Evidence confidence',
    definition: EVIDENCE_DEFINITION,
  };

  const levels: Record<EvidenceLevel, number> = { high: 0, medium: 0, low: 0, insufficient_data: 0, unlabelled: 0 };
  let withoutBenchmark = 0;
  let threeDimensional = 0;
  for (const finding of findings) {
    levels[evidenceLevelOf(finding)] += 1;
    if (usedNoBenchmark(finding)) withoutBenchmark += 1;
    if (finding.confidenceBasis) threeDimensional += 1;
  }

  /**
   * The same keys on every path.
   *
   * Built once rather than spread at each `return`, because the three exits —
   * no findings, nothing labelled, measured — were drifting: a consumer
   * reading `breakdown.no_benchmark_involved` would have found it on one of
   * them and `undefined` on the others, which is the kind of gap that gets
   * read as a zero.
   */
  const breakdown: Record<string, number> = {
    ...levels,
    /** Findings whose benchmark dimension is `not_applicable`. Never a deduction. */
    no_benchmark_involved: withoutBenchmark,
    /** How many findings carry the three-dimension basis rather than a bare level. */
    three_dimensional: threeDimensional,
  };

  // `insufficient_data` is a RECORDED judgement — the rule looked and said the
  // data does not support the observation — so it counts as labelled. It sits
  // in the denominator and out of the numerator, like a medium or a low.
  const labelled = levels.high + levels.medium + levels.low + levels.insufficient_data;

  if (findings.length === 0) {
    return {
      ...base,
      value: null,
      counted: 0,
      applicable: 0,
      state: 'unmeasurable',
      explanation:
        'No findings were raised for this account, so there is no evidence to weigh. An empty finding list is not a verdict of strong evidence.',
      remedy: null,
      detail: [],
      breakdown,
      caveats: [],
    };
  }

  // Graceful degradation. The detection engine is still being taught to record
  // a level on every rule; until it does, the honest answer is that we do not
  // know how strong the evidence is — NOT that it is strong, and not that it
  // is weak. Scoring an unlabelled set as 0 would read as "all heuristics".
  if (labelled === 0) {
    return {
      ...base,
      value: null,
      counted: 0,
      applicable: 0,
      state: 'unmeasurable',
      explanation: `${findings.length} finding(s) were raised, and none of them carries a recorded evidence level yet. That is a gap in how the findings are recorded, not a judgement that the evidence behind them is weak.`,
      remedy: null,
      detail: [],
      breakdown,
      caveats: [
        'Evidence levels are not yet recorded on every detection rule. Until they are, treat the findings below on the strength of the evidence each one prints.',
      ],
    };
  }

  const state = stateOf(levels.high, findings.length);
  const detail: string[] = [];
  if (levels.medium > 0) detail.push(`${levels.medium} finding(s) rest on medium-confidence evidence.`);
  if (levels.low > 0) {
    detail.push(
      `${levels.low} finding(s) rest on low-confidence evidence — typically a threshold we chose rather than a published or structural one.`,
    );
  }
  if (levels.insufficient_data > 0) {
    detail.push(
      `${levels.insufficient_data} finding(s) were recorded as not having enough data behind the observation itself.`,
    );
  }
  if (levels.unlabelled > 0) detail.push(`${levels.unlabelled} finding(s) carry no recorded evidence level.`);
  if (withoutBenchmark > 0) {
    // Said out loud rather than left to be inferred from a count. The reader
    // who sees "no benchmark" next to a finding needs to be told, in the same
    // breath, that it did not cost the finding anything here.
    detail.push(
      `${withoutBenchmark} finding(s) compare the account against itself, with no benchmark involved. That is a limit on what they can be compared against, not on how well the data supports them, so it does not lower this figure.`,
    );
  }

  return {
    ...base,
    value: ratioOf(levels.high, findings.length),
    counted: levels.high,
    applicable: findings.length,
    state,
    explanation:
      state === 'complete'
        ? `All ${findings.length} findings rest on high-confidence evidence — a figure read from your own file or a relationship that cannot be otherwise.`
        : `${levels.high} of ${findings.length} findings rest on high-confidence evidence. The rest are listed below with the strength of what sits behind them. A lower-confidence finding is not wrong; it rests on a rule of thumb rather than a measurement, and it is labelled so you can weigh it accordingly.`,
    remedy:
      state === 'complete'
        ? null
        : 'Supplying the data each finding names as missing — a search-terms export, conversion values, a longer reporting period — is what turns a rule of thumb into a measurement.',
    detail,
    breakdown,
    caveats: levels.unlabelled > 0 ? ['Some findings carry no recorded evidence level and are counted as unproven.'] : [],
  };
}

/* ---------------------------------------------------------------- *
 * 6 — Historical confidence: is there a trend?
 * ---------------------------------------------------------------- */

/**
 * How many separate observations of the same account a direction needs.
 *
 * Two points make a line through any two points; three is the smallest number
 * at which a move can be distinguished from a pair of readings. It is stated
 * here so the dimension can print what it is waiting for.
 */
export const MIN_OBSERVATIONS_FOR_TREND = 3;

const HISTORICAL_DEFINITION = `Whether enough separate observations of this account exist to identify a direction. ${MIN_OBSERVATIONS_FOR_TREND} are needed. This is a threshold, not a ratio: a trend is not something you can have a third of.`;

/**
 * Always reported, today always unmeasurable.
 *
 * The system analyses one snapshot, so no report has ever been able to say
 * whether a number is rising or falling. That is worth printing. A dimension
 * silently omitted reads as a dimension that was fine, and a reader who is not
 * told the report has no memory will take "CTR is 2.1%" as a trend statement
 * it cannot support. `observations` is an input so that the historical store,
 * when it lands, moves this dimension without this file changing shape.
 */
export function assessHistoricalConfidence(observations = 1): DimensionReport {
  const seen = Number.isFinite(observations) && observations > 0 ? Math.floor(observations) : 1;
  const sufficient = seen >= MIN_OBSERVATIONS_FOR_TREND;

  return {
    dimension: 'historical_confidence',
    label: 'Historical confidence',
    definition: HISTORICAL_DEFINITION,
    // A step, not a share. Reporting 1/3 = 0.33 would imply a third of a trend
    // exists, and a consumer averaging that into anything would be averaging a
    // quantity that has no middle.
    value: sufficient ? 1 : null,
    counted: seen,
    applicable: MIN_OBSERVATIONS_FOR_TREND,
    state: sufficient ? 'complete' : 'unmeasurable',
    explanation: sufficient
      ? `${seen} separate observations of this account are on record, which is enough to describe a direction over time.`
      : `This report looks at a single snapshot of your account${seen > 1 ? `, and ${seen} observation(s) are on record` : ''}. Nothing in it can tell you whether a number is rising or falling — every figure here describes the period in the file and nothing before it. At least ${MIN_OBSERVATIONS_FOR_TREND} separate periods are needed before a direction can be claimed.`,
    remedy: sufficient
      ? null
      : `Upload exports for ${MIN_OBSERVATIONS_FOR_TREND} or more consecutive periods to see direction rather than a single reading.`,
    detail: sufficient ? [] : ['No prior analysis of this account is on record to compare this one against.'],
    breakdown: { observations: seen, required: MIN_OBSERVATIONS_FOR_TREND },
    caveats: [],
  };
}

/* ---------------------------------------------------------------- *
 * The state mapping
 * ---------------------------------------------------------------- */

export type DimensionValues = Record<ConfidenceDimensionId, number | null>;

/**
 * Evaluate one condition.
 *
 * Null satisfies neither threshold test. See the note on ANALYSIS_STATE_RULES:
 * reading an unmeasured dimension as "below the floor" is the exact mistake
 * this module exists to stop.
 */
export function conditionHolds(condition: StateCondition, values: DimensionValues): boolean {
  const value = values[condition.dimension] ?? null;
  switch (condition.test) {
    case 'unmeasurable':
      return value === null;
    case 'below':
      return value !== null && condition.threshold !== undefined && value < condition.threshold;
    case 'at_least':
      return value !== null && condition.threshold !== undefined && value >= condition.threshold;
  }
}

/**
 * The documented function from dimension values to one qualitative state.
 *
 * Pure, and exported separately from the report builder so the mapping can be
 * tested at every boundary without constructing a CSV to reach each one.
 */
export function resolveAnalysisState(values: DimensionValues): { state: AnalysisState; rule: StateRule } {
  const rule =
    ANALYSIS_STATE_RULES.find((candidate) =>
      candidate.conditions.every((condition) => conditionHolds(condition, values)),
    ) ?? ANALYSIS_STATE_RULES[ANALYSIS_STATE_RULES.length - 1]!;
  return { state: rule.state, rule };
}

/** The values the mapping reads, pulled off a built dimension set. */
export function dimensionValues(dimensions: readonly DimensionReport[]): DimensionValues {
  const values = Object.fromEntries(CONFIDENCE_DIMENSIONS.map((id) => [id, null])) as DimensionValues;
  for (const dimension of dimensions) values[dimension.dimension] = dimension.value;
  return values;
}

/* ---------------------------------------------------------------- *
 * The report
 * ---------------------------------------------------------------- */

/**
 * NOTE WHAT IS ABSENT: there is no `overall`, `score` or `percentage` field.
 *
 * Not an oversight. A single figure here would be read as the answer to all
 * six questions, which is the failure the module was written to end. The
 * strongest summary the dimensions support is `state`, which is a word from a
 * closed set with a published mapping.
 */
export type ConfidenceReport = {
  state: AnalysisState;
  stateLabel: string;
  /** Which rule in ANALYSIS_STATE_RULES decided, so the state is auditable. */
  stateRule: string;
  stateExplanation: string;
  /** One entry per dimension, in CONFIDENCE_DIMENSIONS order, always all six. */
  dimensions: DimensionReport[];
  /** The rule the whole framework follows, carried so the report can print it. */
  methodology: string;
};

export const CONFIDENCE_METHODOLOGY =
  'Confidence is reported as six separate measures, never as one number. Each is a stated ratio of two counts, or null when it could not be measured at all. A measure that is null means the question could not be asked — it does not mean zero, and it does not mean the account performed badly.';

export type ConfidenceInput = {
  analysis: Analysis;
  comparisons: readonly BenchmarkComparison[];
  findings: readonly Finding[];
  platform: Platform;
  /**
   * The parse, for completeness and validity. Optional because a non-CSV
   * adapter has no column list or raw cells — those two dimensions then report
   * `unmeasurable` rather than being faked from the canonical model.
   */
  report?: ParsedReport | null;
  /** Used only for the plain-words reason a market has no benchmarks. */
  market?: Market | null;
  /** Observations of this account on record. Defaults to 1 — the snapshot in hand. */
  observations?: number;
};

export function assessConfidence(input: ConfidenceInput): ConfidenceReport {
  const { analysis, comparisons, findings, platform, report = null } = input;

  const dimensions: DimensionReport[] = [
    assessDataCompleteness(report, platform),
    assessDataValidity(report),
    assessMetricCoverage(analysis, platform, report),
    assessBenchmarkCoverage(analysis, comparisons, platform, input.market ?? null),
    assessEvidenceConfidence(findings),
    assessHistoricalConfidence(input.observations),
  ];

  const { state, rule } = resolveAnalysisState(dimensionValues(dimensions));

  return {
    state,
    stateLabel: ANALYSIS_STATE_LABELS[state],
    stateRule: rule.id,
    stateExplanation: rule.explanation,
    dimensions,
    methodology: CONFIDENCE_METHODOLOGY,
  };
}

/** One dimension by name, for consumers that want it without a `find`. */
export function dimensionOf(report: ConfidenceReport, id: ConfidenceDimensionId): DimensionReport {
  const found = report.dimensions.find((dimension) => dimension.dimension === id);
  // Every report carries all six by construction; this is the type narrowing,
  // not a runtime possibility.
  if (!found) throw new Error(`confidence report is missing dimension ${id}`);
  return found;
}
