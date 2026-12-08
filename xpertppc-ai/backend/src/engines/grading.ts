/**
 * The CSV Performance Grade.
 *
 * Deliberately NOT a measure of how healthy an advertising account is. The
 * uploaded export cannot see search-term waste, Quality Score, impression
 * share or ad strength, so a grade claiming to measure those would be
 * overstating what it knows. This scores what the file supports and reports
 * how much of the weight it could actually reach.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE FOUR RULES
 * ──────────────────────────────────────────────────────────────────────────
 * 1. A metric the CSV did not contain scores `null`, never 0. Absent is not
 *    the same as bad, and scoring it as bad punishes the advertiser for an
 *    export setting. An unscored category also leaves the denominator
 *    entirely — a null that still sat in the divisor would deflate the grade
 *    just as surely as a zero would.
 *
 * 2. Only `verified` benchmarks inform the score. An `indicative` figure is
 *    shown in the report for context but never moves a number, and an
 *    `insufficient` one is a record of a gap, not a benchmark.
 *
 * 3. Every threshold is in `SCORING_MODEL` below, not in the code that reads
 *    it. The grade has to be explainable to the person receiving it, and a
 *    cutoff buried in an `if` can be neither printed nor tested.
 *
 * 4. Same input, same output. Every score emitted here is an integer 0-100 or
 *    null. Unrounded arithmetic used to escape: one report published a
 *    category score of 37.99603174603175, which reads as precision the inputs
 *    cannot support.
 *
 * All arithmetic goes through `metrics.ts`. This file does none of its own.
 */

import {
  GRADE_CATEGORIES,
  type BenchmarkComparison,
  type BenchmarkConfidence,
  type CategoryScore,
  type CsvPerformanceGrade,
  type Finding,
  type GradeCategory,
} from '../contracts/audit';
import { METRIC_LABELS, findPlatform, type MetricKey, type Platform } from '../config';
import { rate, round, share, summarize, type MetricTotals, type TotalField } from './metrics';
import { DETECTION_THRESHOLDS } from './detection';
import { assessConfidence, type ConfidenceInput, type ConfidenceReport } from './confidence';
import type { Analysis, CampaignSummary } from './analyze';

/* ---------------------------------------------------------------- *
 * Publication rules
 * ---------------------------------------------------------------- */

/**
 * Below this share of scorable weight, no headline score is published.
 *
 * At 15% coverage a "0 / F" says the account failed, when what actually
 * happened is that the export omitted almost everything needed to judge it.
 * The category breakdown is still shown — it is the single number that would
 * mislead.
 */
export const MIN_COVERAGE_FOR_SCORE = 0.4;

/**
 * The only benchmark confidence allowed to move a score.
 *
 * Stated as data rather than as a comparison in the code so the report can
 * print the rule it is following, and so a second path cannot quietly admit
 * `indicative` figures while this one refuses them.
 */
export const SCORING_CONFIDENCES: readonly BenchmarkConfidence[] = ['verified'];

/* ---------------------------------------------------------------- *
 * Bands — the documented function from a value to a score
 * ---------------------------------------------------------------- */

/**
 * One segment of a piecewise-linear scoring curve.
 *
 * Bands replaced a chain of `if`s. The chain worked, but it could not be
 * printed in the report, could not be tested at its edges, and nothing
 * stopped two branches overlapping. A table can be read by a test, shown to
 * the user, and checked for continuity.
 *
 * Adjacent bands must meet: `scoreAtTo` of one equals `scoreAtFrom` of the
 * next at a shared edge, so a value landing exactly on a seam scores the same
 * either way. A band with an infinite edge must be flat, because there is no
 * slope across an infinite span.
 */
export type ScoreBand = {
  /** Lower edge of the input range, inclusive. */
  from: number;
  /** Upper edge of the input range, inclusive. */
  to: number;
  /** Score at `from`. */
  scoreAtFrom: number;
  /** Score at `to`. Equal to `scoreAtFrom` for a flat band. */
  scoreAtTo: number;
  /** Plain words for the report. */
  label: string;
};

/** The score a metric sitting exactly on its benchmark receives. */
export const BENCHMARK_PARITY_SCORE = 70;

/**
 * Scoring against a verified benchmark.
 *
 * The input is ADVANTAGE in percent: how far the account sits on the good side
 * of the benchmark, with direction already applied by the benchmark layer. A
 * CPA 30% under benchmark and a CTR 30% over it are both +30 here. Reading the
 * raw signed difference instead would score a cheap CPA as a failure.
 *
 * The curve is asymmetric on purpose. Being far ahead of a benchmark is
 * usually a narrow audience or a brand campaign rather than genuine
 * excellence, so the upside is capped quickly; being far behind it is the
 * thing the audit exists to surface, so the downside runs further.
 */
export const BENCHMARK_BANDS: readonly ScoreBand[] = [
  /*
   * The labels say AHEAD and BEHIND, never above and below.
   *
   * The band input is advantage, so +70 means "70% better than benchmark" for
   * every metric. But "above" also describes numeric position, and for a
   * lower-is-better metric the two point opposite ways: a CPA of 21.70
   * against a benchmark of 72.97 is 70% BETTER and numerically BELOW. The
   * sentence read "far above the benchmark by 70%" next to a score of
   * 100/100 — the score was right and the words contradicted it.
   */
  { from: -Infinity, to: -105, scoreAtFrom: 0, scoreAtTo: 0, label: 'far behind the benchmark' },
  { from: -105, to: 0, scoreAtFrom: 0, scoreAtTo: BENCHMARK_PARITY_SCORE, label: 'behind the benchmark' },
  { from: 0, to: 60, scoreAtFrom: BENCHMARK_PARITY_SCORE, scoreAtTo: 100, label: 'at or ahead of the benchmark' },
  { from: 60, to: Infinity, scoreAtFrom: 100, scoreAtTo: 100, label: 'far ahead of the benchmark' },
];

/**
 * Scoring the share of spend that bought no recorded conversions, in percent.
 *
 * Needs no benchmark: it compares the account only against itself, so it is
 * defensible in a market where no verified figure exists at all. Straight
 * line from "every currency unit reached a converting campaign" to "none did".
 */
/**
 * Share of spend on campaigns that returned LESS THAN THEY COST.
 *
 * Used instead of the non-converting bands whenever the export carries
 * conversion value, because then "did this spend pay for itself" is directly
 * answerable and is the better question.
 *
 * It exists because the non-converting test was passing accounts it should
 * not. A real upload scored 100/100 here while 56% of its spend sat on two
 * campaigns running at 0.43x and 0.28x return — every campaign had recorded
 * at least one conversion, so the only test being applied found nothing. The
 * grade said A while the findings on the same page listed five things worth
 * fixing.
 */
export const UNPROFITABLE_SPEND_BANDS: readonly ScoreBand[] = [
  { from: 0, to: 25, scoreAtFrom: 100, scoreAtTo: 75, label: 'most spend returned more than it cost' },
  { from: 25, to: 50, scoreAtFrom: 75, scoreAtTo: 50, label: 'a quarter to half of spend returned less than it cost' },
  { from: 50, to: 75, scoreAtFrom: 50, scoreAtTo: 25, label: 'most spend returned less than it cost' },
  { from: 75, to: 100, scoreAtFrom: 25, scoreAtTo: 0, label: 'almost no spend returned more than it cost' },
];

export const NON_CONVERTING_SPEND_BANDS: readonly ScoreBand[] = [
  { from: 0, to: 25, scoreAtFrom: 100, scoreAtTo: 75, label: 'most spend reached converting campaigns' },
  { from: 25, to: 50, scoreAtFrom: 75, scoreAtTo: 50, label: 'a quarter to half of spend converted nothing' },
  { from: 50, to: 75, scoreAtFrom: 50, scoreAtTo: 25, label: 'most spend converted nothing' },
  { from: 75, to: 100, scoreAtFrom: 25, scoreAtTo: 0, label: 'almost no spend converted' },
];

/**
 * Where the deduction for spend concentration starts, as a share of spend.
 *
 * Taken from the detection engine rather than written again here. The two had
 * separate copies of 0.5 and either could have been retuned alone, which would
 * have produced a report that deducts points for a concentration it never
 * flagged, or flags one it never deducted for.
 */
export const CONCENTRATION_BAND_START_PCT = DETECTION_THRESHOLDS.spendConcentrationShare * 100;

/**
 * Scoring the largest campaign's share of spend, in percent.
 *
 * One campaign taking most of the budget is not automatically wrong — a single
 * profitable brand campaign is a legitimate account — but it concentrates
 * risk, so it costs points rather than failing outright. The floor is 20, not
 * 0, because a structural choice is not the same as poor performance.
 */
export const SPEND_CONCENTRATION_BANDS: readonly ScoreBand[] = [
  {
    from: 0,
    to: CONCENTRATION_BAND_START_PCT,
    scoreAtFrom: 100,
    scoreAtTo: 100,
    label: 'spend spread across campaigns',
  },
  {
    from: CONCENTRATION_BAND_START_PCT,
    to: 100,
    scoreAtFrom: 100,
    scoreAtTo: 20,
    label: 'spend concentrated in one campaign',
  },
];

/**
 * Scoring how many outcome columns the export carries: 0, 1 or 2.
 *
 * The input to this one is the export itself, which is always readable, so it
 * is never `unavailable`. See `absence_is_the_measurement` below.
 */
export const TRACKING_COVERAGE_BANDS: readonly ScoreBand[] = [
  { from: 0, to: 0, scoreAtFrom: 0, scoreAtTo: 0, label: 'no conversion data' },
  { from: 1, to: 1, scoreAtFrom: 60, scoreAtTo: 60, label: 'conversions tracked, value not' },
  { from: 2, to: 2, scoreAtFrom: 100, scoreAtTo: 100, label: 'conversions and conversion value tracked' },
];

/** Letter boundaries, as data so the report can print the scale beside the grade. */
export const LETTER_BANDS: readonly { letter: string; minScore: number }[] = [
  { letter: 'A', minScore: 90 },
  { letter: 'B', minScore: 80 },
  { letter: 'C', minScore: 70 },
  { letter: 'D', minScore: 60 },
  { letter: 'F', minScore: 0 },
];

/* ---------------------------------------------------------------- *
 * The scoring model — every weight, threshold and missing-data rule
 * ---------------------------------------------------------------- */

/**
 * What happens to a category whose inputs are not in the file.
 *
 * `unavailable` — the normal case. Score `null`, weight out of the
 *   denominator, nothing inferred.
 * `absence_is_the_measurement` — the one documented exception. Tracking
 *   coverage asks "does this export carry outcome measurement?", and that
 *   question is answerable for every file ever uploaded. Its score is not
 *   derived from a missing value; it is derived from which columns exist,
 *   which is always known. Scoring it `null` would hide the single most
 *   consequential fact about an untracked account.
 */
export type MissingDataPolicy = 'unavailable' | 'absence_is_the_measurement';

export type CategoryDefinition = {
  category: GradeCategory;
  label: string;
  /** Default share of the grade. A caller may override; this is what ships. */
  weight: number;
  /** The registry metric this category judges, or null when it judges the export. */
  metric: MetricKey | null;
  /** Totals that must be present for the category to be scorable at all. */
  requires: readonly TotalField[];
  /** Tried in order. `benchmark` is only reachable with a verified source. */
  basisOrder: readonly ('benchmark' | 'internal')[];
  /** Benchmark metrics consulted, in order of preference. */
  benchmarkMetrics: readonly MetricKey[];
  /** Bands used when a verified benchmark is available. */
  benchmarkBands: readonly ScoreBand[] | null;
  /** What the internal bands are measured against, stated in its unit. */
  internalInput: string | null;
  internalBands: readonly ScoreBand[] | null;
  missing: MissingDataPolicy;
  /** Printed when the category could not be scored. */
  missingNote: string;
};

/**
 * The whole grade, in one inspectable table.
 *
 * Everything a reader would need to reproduce the number by hand is here:
 * what each category measures, what it is worth, which metric feeds it, which
 * curve turns that metric into a score, and what happens when the metric is
 * not in the file. `gradeCsvPerformance` reads this table; it does not hold
 * any cutoffs of its own.
 */
export const SCORING_MODEL: readonly CategoryDefinition[] = [
  {
    category: 'click_engagement',
    label: 'Click engagement',
    weight: 25,
    metric: 'ctr',
    requires: ['impressions', 'clicks'],
    basisOrder: ['benchmark'],
    benchmarkMetrics: ['ctr'],
    benchmarkBands: BENCHMARK_BANDS,
    internalInput: null,
    internalBands: null,
    missing: 'unavailable',
    missingNote:
      'Click-through rate can only be judged against an outside figure. Without a verified benchmark for this market, platform and industry, there is nothing to say whether a rate is good, so it is left unscored rather than guessed at.',
  },
  {
    category: 'conversion_performance',
    label: 'Conversion performance',
    weight: 30,
    metric: 'conversionRate',
    requires: ['conversions'],
    basisOrder: ['benchmark', 'internal'],
    benchmarkMetrics: ['conversionRate'],
    benchmarkBands: BENCHMARK_BANDS,
    internalInput: 'Share of spend on campaigns that recorded no conversions, in percent',
    internalBands: NON_CONVERTING_SPEND_BANDS,
    missing: 'unavailable',
    missingNote:
      'The export contained no conversions column. That is a missing measurement, not a poor result, so this category is left unscored and its weight is removed from the grade.',
  },
  {
    category: 'cost_efficiency',
    label: 'Cost efficiency',
    weight: 20,
    metric: 'cpa',
    requires: ['cost'],
    basisOrder: ['benchmark'],
    /** Cost per conversion first; cost per click only when there is no CPA benchmark. */
    benchmarkMetrics: ['cpa', 'cpc'],
    benchmarkBands: BENCHMARK_BANDS,
    internalInput: null,
    internalBands: null,
    missing: 'unavailable',
    missingNote:
      'A cost is only high or low relative to something. With no verified cost benchmark in a currency matching this account, there is no basis to score one, and the account cannot be compared against itself on price.',
  },
  {
    category: 'spend_distribution',
    label: 'Spend distribution',
    weight: 10,
    metric: null,
    requires: ['cost'],
    basisOrder: ['internal'],
    benchmarkMetrics: [],
    benchmarkBands: null,
    internalInput: "Largest campaign's share of account spend, in percent",
    internalBands: SPEND_CONCENTRATION_BANDS,
    missing: 'unavailable',
    missingNote:
      'Spend distribution needs a cost column and more than one campaign. With one campaign there is nothing to distribute, which is a fact about the export rather than a verdict on the account.',
  },
  {
    category: 'tracking_coverage',
    label: 'Tracking coverage',
    weight: 15,
    metric: null,
    requires: [],
    basisOrder: ['internal'],
    benchmarkMetrics: [],
    benchmarkBands: null,
    internalInput: 'Number of outcome columns present: conversions and conversion value',
    internalBands: TRACKING_COVERAGE_BANDS,
    missing: 'absence_is_the_measurement',
    missingNote:
      'Always scorable: whether an export carries conversion tracking is visible in every export, including one that carries none.',
  },
];

export const DEFAULT_WEIGHTS: Record<GradeCategory, number> = Object.fromEntries(
  SCORING_MODEL.map((definition) => [definition.category, definition.weight]),
) as Record<GradeCategory, number>;

const DEFINITIONS = new Map<GradeCategory, CategoryDefinition>(
  SCORING_MODEL.map((definition) => [definition.category, definition]),
);

export type GradingInput = {
  analysis: Analysis;
  findings: Finding[];
  comparisons: BenchmarkComparison[];
  weights?: Partial<Record<GradeCategory, number>>;
  /**
   * Decides which diagnostics the scope note names. Optional so existing
   * callers compile, but the assembler always passes it — without it the note
   * falls back to neutral wording rather than guessing a platform.
   */
  platform?: Platform;
  /**
   * The confidence report, carried onto the grade so a consumer reading
   * `coverage` sees the other five dimensions in the same object.
   *
   * It is an INPUT, not something this file computes, and nothing here reads
   * it. The grade's arithmetic must stay a function of the metrics and the
   * benchmarks alone — a score that moved because the evidence behind a
   * finding was labelled `low` would be mixing "how the account performed"
   * with "how well we can see it", which is the conflation the confidence
   * framework exists to end.
   *
   * Use `gradeWithConfidence` to have it built and attached in one call.
   */
  confidence?: ConfidenceReport;
};

/**
 * Carried on every grade and repeated at the top of the report, so no consumer
 * can render a number without the sentence that bounds it.
 */
/**
 * The scope sentence, in the platform's own vocabulary.
 *
 * It used to be one constant naming Quality Score and impression share, which
 * are Google concepts. A Meta advertiser was told the assessment did not
 * evaluate two things that do not exist on their platform — which is true, and
 * useless, and makes the rest of the sentence look like boilerplate.
 */
function scopeNoteFor(platform: Platform | undefined): string {
  const diagnostics = (platform && findPlatform(platform)?.outOfScopeDiagnostics) ?? 'account-level diagnostics';
  return (
    'This assessment is based on the metrics available in the uploaded CSV. It does not evaluate ' +
    `${diagnostics}, or other account-level diagnostics.`
  );
}

/** @deprecated Platform-neutral fallback. Use `scopeNoteFor(platform)`. */
const SCOPE_NOTE = scopeNoteFor(undefined);

/* ---------------------------------------------------------------- *
 * Band evaluation
 * ---------------------------------------------------------------- */

/** Always an integer 0-100. Nothing with a decimal point reaches the report. */
function clampScore(value: number): number {
  return Math.round(Math.max(0, Math.min(100, value)));
}

/**
 * Evaluate a value against a band table.
 *
 * Null in, null out — this is the last line of defence for rule 1, so a
 * missing input cannot fall through to a zero. Values outside the table are
 * clamped to its ends rather than extrapolated, because a curve fitted to a
 * sane range says nothing useful beyond it.
 */
export function scoreFromBands(bands: readonly ScoreBand[], value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  const first = bands[0];
  const last = bands[bands.length - 1];
  if (!first || !last) return null;

  const bounded = Math.min(Math.max(value, first.from), last.to);
  const band =
    bands.find((candidate) => bounded >= candidate.from && bounded <= candidate.to) ??
    [...bands].reverse().find((candidate) => bounded >= candidate.from) ??
    first;

  // A flat band answers directly. This also covers the infinite-edge bands,
  // where a span of Infinity would otherwise make the interpolation NaN.
  if (band.scoreAtFrom === band.scoreAtTo) return clampScore(band.scoreAtFrom);

  const span = band.to - band.from;
  if (!Number.isFinite(span) || span <= 0) return clampScore(band.scoreAtFrom);

  const position = (bounded - band.from) / span;
  return clampScore(band.scoreAtFrom + (band.scoreAtTo - band.scoreAtFrom) * position);
}

/** The band a value falls in, for the plain-words half of a rationale. */
function bandLabel(bands: readonly ScoreBand[], value: number): string {
  const match = bands.find((candidate) => value >= candidate.from && value <= candidate.to);
  return match?.label ?? bands[bands.length - 1]?.label ?? '';
}

/* ---------------------------------------------------------------- *
 * Benchmarks
 * ---------------------------------------------------------------- */

/**
 * The first comparison for this metric that is allowed to score.
 *
 * `available` alone is not enough. An indicative comparison is available, has
 * a number and a source, and renders fine in the report — and must still be
 * invisible to the arithmetic.
 */
function scoringComparison(
  comparisons: readonly BenchmarkComparison[],
  metric: MetricKey,
): Extract<BenchmarkComparison, { available: true }> | undefined {
  return comparisons.find(
    (comparison): comparison is Extract<BenchmarkComparison, { available: true }> =>
      comparison.available &&
      comparison.metric === metric &&
      SCORING_CONFIDENCES.includes(comparison.source.confidence),
  );
}

/**
 * How far the account sits on the GOOD side of the benchmark, in percent.
 *
 * `differencePct` is signed relative to the benchmark and knows nothing about
 * direction; `assessment` has already applied it. Scoring the raw sign would
 * mark a cost per click 40% under benchmark as a 40% failure.
 */
function advantagePct(comparison: Extract<BenchmarkComparison, { available: true }>): number | null {
  if (!Number.isFinite(comparison.differencePct)) return null;
  if (comparison.assessment === 'in_line') return 0;
  const magnitude = Math.abs(comparison.differencePct);
  return comparison.assessment === 'better' ? magnitude : -magnitude;
}

/* ---------------------------------------------------------------- *
 * Category scoring
 * ---------------------------------------------------------------- */

type Outcome = Pick<CategoryScore, 'score' | 'rationale' | 'basis'>;

function unavailable(rationale: string): Outcome {
  return { score: null, rationale, basis: 'unavailable' };
}

/** Two decimals for display. A null prints as words, never as 0 or a dash. */
function fixed(value: number | null, decimals = 2): string {
  const rounded = round(value, decimals);
  return rounded === null ? 'not available' : rounded.toFixed(decimals);
}

function wholePct(value: number): string {
  return `${Math.round(value)}%`;
}

function scoreAgainstBenchmark(
  definition: CategoryDefinition,
  comparison: Extract<BenchmarkComparison, { available: true }>,
  actualText: string,
): Outcome {
  const bands = definition.benchmarkBands ?? BENCHMARK_BANDS;
  const advantage = advantagePct(comparison);
  const score = scoreFromBands(bands, advantage);

  // A comparison whose difference is not a finite number is not a comparison.
  // Marking it `benchmark` with a null score would claim a source informed a
  // score that does not exist.
  if (score === null || advantage === null) {
    return unavailable(
      `${actualText} A verified benchmark for ${METRIC_LABELS[comparison.metric].toLowerCase()} was matched, but its difference could not be calculated, so nothing was scored from it.`,
    );
  }

  return {
    score,
    basis: 'benchmark',
    rationale:
      `${actualText} Against a verified benchmark of ${fixed(comparison.benchmark)} ` +
      `(${comparison.source.name}, ${comparison.precision} match), that is ${bandLabel(bands, advantage)} ` +
      `by ${wholePct(Math.abs(advantage))}.`,
  };
}

/**
 * A share of a total, 0-1, or null when the total cannot carry one.
 *
 * `share` in metrics.ts already refuses a zero or negative base. This adds the
 * other end: real exports carry credits and adjustments as negative rows, so a
 * single campaign's cost can exceed an account total those rows have eaten
 * into. "The largest campaign holds 132% of spend" is arithmetic printed as a
 * finding, and a score derived from it would be worse than no score.
 */
function boundedShare(part: number | null, whole: number | null): number | null {
  const value = share(part, whole);
  return value === null || value > 1 ? null : value;
}

function toTotals(campaign: CampaignSummary): MetricTotals {
  return {
    impressions: campaign.impressions,
    clicks: campaign.clicks,
    cost: campaign.cost,
    conversions: campaign.conversions,
    conversionValue: campaign.conversionValue,
  };
}

/**
 * Campaigns that spent money and recorded nothing back.
 *
 * `conversions === 0` is strict on purpose: a campaign whose conversions cell
 * was blank has `null` here, and counting it as a zero would invent a failure
 * out of an empty cell.
 */
function nonConverting(campaigns: readonly CampaignSummary[]): CampaignSummary[] {
  return campaigns.filter((campaign) => (campaign.cost ?? 0) > 0 && campaign.conversions === 0);
}

/**
 * Campaigns that returned less in recorded conversion value than they cost.
 *
 * `roas !== null` matters: a campaign whose conversion value cells were blank
 * cannot be judged on return, and excluding it is the honest move — counting
 * it as unprofitable would invent a failure out of an empty cell, exactly as
 * counting a blank conversions cell as zero would.
 *
 * A campaign with spend and no conversions has a value of 0 and therefore a
 * return of 0, so it is caught here too. This test strictly contains the
 * non-converting one.
 */
function belowBreakEven(campaigns: readonly CampaignSummary[]): CampaignSummary[] {
  return campaigns.filter(
    (campaign) => (campaign.cost ?? 0) > 0 && campaign.roas !== null && campaign.roas < 1,
  );
}

function scoreClickEngagement(analysis: Analysis, comparisons: readonly BenchmarkComparison[]): Outcome {
  const definition = DEFINITIONS.get('click_engagement')!;
  const ctr = analysis.summary.ctr;

  if (ctr === null) {
    return unavailable('The export did not contain the impressions and clicks needed to calculate click-through rate.');
  }

  const comparison = scoringComparison(comparisons, 'ctr');
  if (!comparison) {
    return unavailable(`Account click-through rate is ${fixed(ctr)}%. ${definition.missingNote}`);
  }

  return scoreAgainstBenchmark(definition, comparison, `Account click-through rate is ${fixed(ctr)}%.`);
}

function scoreConversionPerformance(analysis: Analysis, comparisons: readonly BenchmarkComparison[]): Outcome {
  const definition = DEFINITIONS.get('conversion_performance')!;
  const summary = analysis.summary;

  if (summary.conversions === null) return unavailable(definition.missingNote);

  const comparison = scoringComparison(comparisons, 'conversionRate');
  if (comparison) {
    return scoreAgainstBenchmark(
      definition,
      comparison,
      `Account conversion rate is ${fixed(summary.conversionRate)}%.`,
    );
  }

  // No benchmark, so the account is compared against itself. This needs no
  // outside figure, which is why it is still answerable in a market where no
  // verified benchmark exists.
  //
  // Which question gets asked depends on what the file can answer. With
  // conversion value present, "did this spend pay for itself" is directly
  // measurable and is the one that matters; without it, the only answerable
  // question is whether the campaign recorded anything at all.
  const hasValue = summary.conversionValue !== null;
  const dead = hasValue ? belowBreakEven(analysis.campaigns) : nonConverting(analysis.campaigns);
  // An empty set spent nothing, and that IS a measurement — unlike a missing
  // column, which `share` would correctly refuse to divide.
  const deadCost = dead.length === 0 ? 0 : summarize(dead.map(toTotals)).cost;
  const deadShare = boundedShare(deadCost, summary.cost);

  if (deadShare === null) {
    return unavailable(
      `Conversions are recorded, but this export's spend total (${fixed(summary.cost)}) cannot carry a share — it is zero, negative, or smaller than a single campaign's spend, which is what credits and adjustments in a file look like. The share of spend that converted nothing is left uncalculated rather than estimated.`,
    );
  }

  const deadPct = deadShare * 100;
  const bands = hasValue ? UNPROFITABLE_SPEND_BANDS : (definition.internalBands ?? NON_CONVERTING_SPEND_BANDS);
  const measured = hasValue
    ? 'of spend went to campaigns that returned less in recorded conversion value than they cost'
    : 'of spend went to campaigns with no recorded conversions';
  return {
    score: scoreFromBands(bands, deadPct),
    basis: 'internal',
    rationale:
      `${wholePct(deadPct)} ${measured} — ${bandLabel(bands, deadPct)}. ` +
      `Scored from this account's own data; no verified conversion rate benchmark was available.`,
  };
}

function scoreCostEfficiency(analysis: Analysis, comparisons: readonly BenchmarkComparison[]): Outcome {
  const definition = DEFINITIONS.get('cost_efficiency')!;
  const summary = analysis.summary;

  const cpa = scoringComparison(comparisons, 'cpa');
  if (cpa) {
    return scoreAgainstBenchmark(definition, cpa, `Cost per conversion is ${fixed(summary.cpa)}.`);
  }

  // Second choice, and said out loud. Cost per click answers a narrower
  // question than cost per conversion, and a reader who is not told which one
  // was used cannot judge the score.
  const cpc = scoringComparison(comparisons, 'cpc');
  if (cpc) {
    return scoreAgainstBenchmark(
      definition,
      cpc,
      `Average cost per click is ${fixed(summary.averageCpc)}, used because no verified cost-per-conversion benchmark was available.`,
    );
  }

  return unavailable(definition.missingNote);
}

function scoreSpendDistribution(analysis: Analysis): Outcome {
  const definition = DEFINITIONS.get('spend_distribution')!;
  const summary = analysis.summary;

  if (analysis.campaigns.length < 2 || summary.cost === null) return unavailable(definition.missingNote);

  const costs = analysis.campaigns
    .map((campaign) => campaign.cost)
    .filter((cost): cost is number => cost !== null && Number.isFinite(cost));
  if (costs.length === 0) return unavailable(definition.missingNote);

  const topShare = boundedShare(Math.max(...costs), summary.cost);
  if (topShare === null) {
    return unavailable(
      `Total spend in this export is ${fixed(summary.cost)}, which cannot be used as a base for a share of spend, so spend distribution is left unscored rather than reported as a figure the file does not support.`,
    );
  }

  const topPct = topShare * 100;
  const bands = definition.internalBands ?? SPEND_CONCENTRATION_BANDS;
  return {
    score: scoreFromBands(bands, topPct),
    basis: 'internal',
    rationale:
      `The largest campaign holds ${wholePct(topPct)} of spend across ${analysis.campaigns.length} campaigns — ` +
      `${bandLabel(bands, topPct)}. Deductions start at ${wholePct(CONCENTRATION_BAND_START_PCT)}.`,
  };
}

function scoreTrackingCoverage(analysis: Analysis): Outcome {
  const definition = DEFINITIONS.get('tracking_coverage')!;
  const summary = analysis.summary;
  const hasConversions = summary.conversions !== null;
  const hasValue = summary.conversionValue !== null;
  const columns = hasConversions ? (hasValue ? 2 : 1) : 0;
  const bands = definition.internalBands ?? TRACKING_COVERAGE_BANDS;

  const rationale = hasConversions
    ? hasValue
      ? 'The export includes both conversions and conversion value, so return on spend can be measured.'
      : 'Conversions are tracked but conversion value is absent, so return on ad spend cannot be calculated.'
    : hasValue
      ? 'The export carries conversion value but no conversions column, so outcomes cannot be counted and no rate can be derived from them.'
      : 'No conversion data in the export. Without it, nothing in this account can be judged on outcomes.';

  return {
    score: scoreFromBands(bands, columns),
    // Scored, not `unavailable`, and this is the single documented exception to
    // rule 1. The input is which columns the file has, which is never missing.
    // An account with no tracking has a real, measurable problem, and hiding it
    // behind a null would remove the most consequential fact in the report.
    basis: 'internal',
    rationale,
  };
}

function scoreCategory(
  category: GradeCategory,
  analysis: Analysis,
  comparisons: readonly BenchmarkComparison[],
): Outcome {
  switch (category) {
    case 'click_engagement':
      return scoreClickEngagement(analysis, comparisons);
    case 'conversion_performance':
      return scoreConversionPerformance(analysis, comparisons);
    case 'cost_efficiency':
      return scoreCostEfficiency(analysis, comparisons);
    case 'spend_distribution':
      return scoreSpendDistribution(analysis);
    case 'tracking_coverage':
      return scoreTrackingCoverage(analysis);
  }
}

/* ---------------------------------------------------------------- *
 * The grade
 * ---------------------------------------------------------------- */

function resolveWeights(overrides: Partial<Record<GradeCategory, number>> | undefined): Record<GradeCategory, number> {
  const weights = { ...DEFAULT_WEIGHTS };
  for (const category of GRADE_CATEGORIES) {
    const override = overrides?.[category];
    // A negative or unreadable weight would corrupt the denominator silently.
    if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
      weights[category] = override;
    }
  }
  return weights;
}

/**
 * A grade that carries its confidence report.
 *
 * `coverage` stays exactly what it was — the share of the grade's WEIGHT that
 * could be scored — because it is correct about that and the report is tested
 * on it. What changes is that it is no longer the only thing in the object
 * answering "how much do we know?", so nobody has to read it as an answer to
 * the four questions it cannot answer.
 */
export type GradeWithConfidence = CsvPerformanceGrade & {
  confidence: ConfidenceReport;
  breakdown: GradeBreakdown;
};

/**
 * A grade that carries the arithmetic behind its own headline.
 *
 * `breakdown` is not optional. The contract type `CsvPerformanceGrade` is
 * orchestrator-owned and still describes the grade as it was; this is the
 * widened shape every function in this file actually returns, so no consumer
 * can be handed a score without the sum that produced it.
 */
export type GradedPerformance = CsvPerformanceGrade & {
  breakdown: GradeBreakdown;
  confidence?: ConfidenceReport;
};

/* ---------------------------------------------------------------- *
 * The breakdown — the arithmetic, shown
 * ---------------------------------------------------------------- */

/**
 * WHY THIS EXISTS
 *
 * A published report read "Grade D, 69/100, 55% coverage" over a list of
 * category scores, and nobody holding it could get back to 69. The categories
 * that scored were 44, 100 and 100; no mean of those three is 69, and the two
 * that are missing from the arithmetic are missing from the page as well. The
 * reader is left to either take the number on trust or assume it is wrong.
 *
 * The grade is a weighted mean over a denominator that SHRINKS when a category
 * cannot be scored, and both halves of that have to be visible or the sum
 * cannot be checked. So every category now publishes three things it was
 * keeping to itself: its weight, its weight as a share of the denominator that
 * was actually used, and the POINTS it put into the headline. Those points sum
 * to the score.
 *
 * Nothing here re-scores anything. Every number below is read off the same
 * `CategoryScore` list the report already prints; this is disclosure.
 */

/**
 * Decimal places the breakdown publishes its arithmetic at.
 *
 * Four, matching `coverage`, which is the other fraction this file publishes.
 * Rule 4 bans unrounded floats from SCORES — a category score of
 * 37.99603174603175 claims precision the inputs cannot support — and a
 * contribution is the same kind of figure, so it is held to the same rule.
 */
export const BREAKDOWN_PRECISION = 4;

/**
 * How far the sum of the contributions may sit from the score, and why it is
 * not zero.
 *
 * Each contribution is rounded to `BREAKDOWN_PRECISION` before publication, so
 * at most five of them can drift by half a unit in the last place each: five
 * times 5e-5 is 2.5e-4. The tolerance is 1e-3 — wide enough to absorb that,
 * and four orders of magnitude tighter than the one point that would be needed
 * to hide a genuine mistake in the weighting.
 *
 * Anyone wanting the sum to the last bit can recompute it from `score`,
 * `weight` and `denominator`, which are published as exact integers precisely
 * so that recomputation is possible without trusting the rounded figures.
 */
export const CONTRIBUTION_SUM_TOLERANCE = 1e-3;

export type CategoryContribution = {
  category: GradeCategory;
  /** The category's name in the words the report prints. */
  label: string;
  /** Exactly the score on the matching `CategoryScore`. Integer or null. */
  score: number | null;
  /** The weight this run used, after any caller override. An integer. */
  weight: number;
  /**
   * `weight / denominator`, 0-1 — the share of the grade this category
   * actually carried once the unscored categories had left. Null when the
   * category is not in the denominator.
   *
   * This is the number that explains the gap between "worth 30 of 100" and
   * "decided 55% of the published grade", and it was the missing step that
   * made 69 unreachable from the printed page.
   */
  effectiveWeight: number | null;
  /** `score × effectiveWeight`, in points of the final 0-100. Null when unscored. */
  contribution: number | null;
  scored: boolean;
  basis: CategoryScore['basis'];
  /** The same sentence the category carries, repeated so the row stands alone. */
  rationale: string;
  missing: MissingDataPolicy;
  /**
   * Why this category's weight left the denominator, in the scoring model's
   * own words. Null when it stayed in.
   *
   * Taken from `missingNote` rather than written again here: the report was
   * already carrying the sentence and the breakdown was the one place it was
   * not reaching.
   */
  exclusionReason: string | null;
};

export type GradeBreakdown = {
  /** Sum of the weights of the categories that scored. The divisor. */
  denominator: number;
  /** Sum of every weight, scored or not. 100 unless a caller overrode one. */
  totalWeight: number;
  /** Weight that left the divisor because its category could not be scored. */
  excludedWeight: number;
  /** `denominator / totalWeight`. The same figure the grade publishes as `coverage`. */
  coverage: number;
  scored: GradeCategory[];
  unscored: GradeCategory[];
  /** One row per category, in SCORING_MODEL order. Always all five. */
  contributions: CategoryContribution[];
  /** Σ contributions, before the final rounding to an integer. Null when nothing scored. */
  summedContributions: number | null;
  /** `summedContributions` rounded to an integer, ignoring the coverage floor. */
  rawScore: number | null;
  /** `rawScore − summedContributions`, so the printed integer is reachable exactly. */
  roundingAdjustment: number | null;
  /** What the report prints. Null when the coverage floor withheld it. */
  publishedScore: number | null;
  letter: string | null;
  withheld: boolean;
  /** The arithmetic written out, ready to print beside the grade. */
  workedExample: string;
  /** The rule the roll-up follows, in one sentence. */
  method: string;
  /** What happens to a category that cannot be scored, in one sentence. */
  missingDataPolicy: string;
  /** The tolerance the contributions are guaranteed to sum within. */
  tolerance: number;
};

const BREAKDOWN_METHOD =
  'The grade is a weighted mean over the categories that could be scored. Each category contributes its score times its weight divided by the sum of the scored weights, and those contributions add up to the published number.';

const BREAKDOWN_MISSING_POLICY =
  'A category the export could not support scores null, never 0, and its weight leaves the divisor entirely. A null left sitting in the divisor would deflate the grade exactly as a zero would, so the grade is computed out of the weight that could be reached and that weight is published as coverage.';

/** "44 × 30" — the per-category term of the numerator, as a reader would write it. */
function contributionTerm(entry: CategoryContribution): string {
  return `${entry.score} × ${entry.weight}`;
}

function workedExampleFor(
  contributions: readonly CategoryContribution[],
  denominator: number,
  summed: number | null,
  rawScore: number | null,
  published: number | null,
  coverage: number,
): string {
  const scored = contributions.filter((entry) => entry.scored);
  if (scored.length === 0 || summed === null || rawScore === null) {
    return 'No category could be scored from this export, so there is no arithmetic to show and no grade is published.';
  }

  const numerator = scored.reduce((total, entry) => total + (entry.score ?? 0) * entry.weight, 0);
  const excluded = contributions.filter((entry) => !entry.scored);
  const excludedText =
    excluded.length === 0
      ? ''
      : ` ${excluded
          .map((entry) => `${entry.label} (${entry.weight})`)
          .join(' and ')} could not be scored, so ${excluded.reduce(
          (total, entry) => total + entry.weight,
          0,
        )} of the weight left the divisor.`;

  const head =
    `(${scored.map(contributionTerm).join(' + ')}) / ${denominator} = ` +
    `${numerator} / ${denominator} = ${summed} → ${rawScore}.`;

  const tail =
    published === null
      ? ` No grade is published: ${Math.round(coverage * 100)}% of the weight could be scored and at least ${Math.round(
          MIN_COVERAGE_FOR_SCORE * 100,
        )}% is required before one number can stand for an account.`
      : '';

  return `${head}${excludedText}${tail}`;
}

/**
 * The roll-up, and the record of how it was done, in one pass.
 *
 * Exported and pure so the arithmetic can be checked against a hand-built
 * category list without constructing a CSV to reach it. `gradeCsvPerformance`
 * reads its score, letter and coverage straight off this — there is no second
 * copy of the weighted mean anywhere in the file, so the breakdown cannot
 * describe a calculation other than the one that happened.
 */
export function buildGradeBreakdown(categories: readonly CategoryScore[]): GradeBreakdown {
  const totalWeight = categories.reduce((total, category) => total + category.weight, 0);
  const scored = categories.filter((category) => category.score !== null);
  const denominator = scored.reduce((total, category) => total + category.weight, 0);

  // Coverage is the share of WEIGHT scored, not the share of categories. Those
  // are different numbers: on the regression fixture three of five categories
  // score, which is 60% of the categories but 55% of the weight, and the weight
  // is what the grade is actually made of.
  const coverage = round(rate(denominator, totalWeight) ?? 0, 4) ?? 0;

  const weightedTotal = scored.reduce((total, category) => total + (category.score ?? 0) * category.weight, 0);
  const mean = rate(weightedTotal, denominator);
  const rawScore = mean === null ? null : clampScore(mean);

  // Withheld rather than published misleadingly. See MIN_COVERAGE_FOR_SCORE.
  const published = coverage >= MIN_COVERAGE_FOR_SCORE ? rawScore : null;

  const contributions: CategoryContribution[] = categories.map((category) => {
    const definition = DEFINITIONS.get(category.category);
    const isScored = category.score !== null;
    // Unrounded on purpose: the rounding happens once, on the contribution, so
    // the published points are not the product of two rounded figures.
    const effectiveWeight = isScored ? rate(category.weight, denominator) : null;

    return {
      category: category.category,
      label: definition?.label ?? category.category,
      score: category.score,
      weight: category.weight,
      effectiveWeight: round(effectiveWeight, 6),
      contribution:
        effectiveWeight === null || category.score === null
          ? null
          : round(category.score * effectiveWeight, BREAKDOWN_PRECISION),
      scored: isScored,
      basis: category.basis,
      rationale: category.rationale,
      missing: definition?.missing ?? 'unavailable',
      // The sentence already exists on the model and was reaching the category
      // rationale but not the arithmetic, which is where a reader looking at a
      // shrunken denominator goes to ask why.
      exclusionReason: isScored ? null : (definition?.missingNote ?? null),
    };
  });

  const summedContributions = mean === null ? null : round(mean, BREAKDOWN_PRECISION);

  return {
    denominator,
    totalWeight,
    excludedWeight: totalWeight - denominator,
    coverage,
    scored: scored.map((category) => category.category),
    unscored: categories.filter((category) => category.score === null).map((category) => category.category),
    contributions,
    summedContributions,
    rawScore,
    // Published so the last step is reachable too. Σ contributions plus this
    // is the integer on the page, exactly — no reader has to guess whether we
    // rounded, truncated or floored.
    roundingAdjustment:
      rawScore === null || summedContributions === null ? null : round(rawScore - summedContributions, BREAKDOWN_PRECISION),
    publishedScore: published,
    letter: published === null ? null : letterFor(published),
    withheld: published === null && rawScore !== null,
    workedExample: workedExampleFor(contributions, denominator, summedContributions, rawScore, published, coverage),
    method: BREAKDOWN_METHOD,
    missingDataPolicy: BREAKDOWN_MISSING_POLICY,
    tolerance: CONTRIBUTION_SUM_TOLERANCE,
  };
}

export function gradeCsvPerformance(input: GradingInput): GradedPerformance {
  const { analysis, comparisons } = input;
  const weights = resolveWeights(input.weights);

  const categories: CategoryScore[] = SCORING_MODEL.map((definition) => {
    const outcome = scoreCategory(definition.category, analysis, comparisons);
    return {
      category: definition.category,
      score: outcome.score,
      weight: weights[definition.category],
      rationale: outcome.rationale,
      basis: outcome.basis,
    };
  });

  /* --- weighted roll-up over scored categories only ----------------
   * Done by `buildGradeBreakdown`, which returns both the numbers and the
   * record of how it reached them. The roll-up used to live here and the
   * disclosure nowhere, which is how a report came to print a score its own
   * category list could not reproduce. One calculation, one explanation.
   */
  const breakdown = buildGradeBreakdown(categories);
  const published = breakdown.publishedScore;

  // findings inform the narrative of the report, never the arithmetic. Scoring
  // the same campaign twice — once as a metric, once as a finding derived from
  // that metric — would double-count it.
  void input.findings;

  return {
    score: published,
    letter: breakdown.letter,
    categories,
    coverage: breakdown.coverage,
    scopeNote: `${scopeNoteFor(input.platform)}${withheldExplanation(published, breakdown.rawScore, breakdown.coverage)}`,
    breakdown,
    // Passed through untouched. Spread conditionally so a caller that supplies
    // no confidence report gets byte-identical output to before — the grade's
    // reproducibility tests compare whole objects.
    ...(input.confidence ? { confidence: input.confidence } : {}),
  };
}

/* ---------------------------------------------------------------- *
 * Grade + confidence, in one call
 * ---------------------------------------------------------------- */

/**
 * The grade and the six confidence dimensions together.
 *
 * The spec requires the grading layer to keep the performance SCORE apart from
 * data coverage, benchmark coverage, evidence confidence and data quality.
 * Keeping them apart in separate fields is only half of it: a consumer that
 * has to assemble them itself will eventually render one without the others,
 * which is how `coverage` came to stand in for all five. This returns them in
 * one object so that cannot happen.
 *
 * It computes the confidence report and then grades EXACTLY as
 * `gradeCsvPerformance` does. The two functions produce the same score,
 * letter, categories and coverage for the same input — the confidence report
 * is reported alongside the score, never into it.
 */
export function gradeWithConfidence(
  input: GradingInput & Omit<ConfidenceInput, 'analysis' | 'comparisons' | 'findings'>,
): GradeWithConfidence {
  const confidence = assessConfidence({
    analysis: input.analysis,
    comparisons: input.comparisons,
    findings: input.findings,
    platform: input.platform,
    report: input.report ?? null,
    market: input.market ?? null,
    observations: input.observations,
  });

  return { ...gradeCsvPerformance({ ...input, confidence }), confidence };
}

/**
 * Plain words for why a number is absent.
 *
 * Written out rather than left to the UI because a missing grade with no
 * explanation reads as a failed one.
 */
function withheldExplanation(published: number | null, rawScore: number | null, coverage: number): string {
  if (published !== null) return '';
  if (rawScore === null) {
    return ' No overall grade is shown because none of the five scoring categories could be scored from this export.';
  }
  return (
    ` No overall grade is shown because only ${Math.round(coverage * 100)}% of the grade's weight could be scored` +
    ` from this export, and at least ${Math.round(MIN_COVERAGE_FOR_SCORE * 100)}% is needed before one number can` +
    ' fairly stand for an account. The categories that could be scored are listed below.'
  );
}

export function letterFor(score: number): string {
  return LETTER_BANDS.find((band) => score >= band.minScore)?.letter ?? 'F';
}
