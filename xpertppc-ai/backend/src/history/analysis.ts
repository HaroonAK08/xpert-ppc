/**
 * The analysis interfaces, and the one of them that is implemented.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE RULE THIS FILE EXISTS TO ENFORCE
 * ──────────────────────────────────────────────────────────────────────────
 * Every capability below has a declared type, so the shape of the answer is
 * fixed now and a later implementation cannot quietly change what callers
 * receive. Exactly one of them computes a number.
 *
 * The others return `insufficient_history` when the data is too thin, and
 * `not_implemented` when it is not — never a value. That distinction matters:
 * "you have 1 period, a trend needs 6" and "you have 9 periods, and we have
 * not chosen a model we are willing to defend" are different sentences, and a
 * single vague "unavailable" would hide the second one, which is the one that
 * is our fault.
 *
 * NOTHING HERE IS A MODEL. No fitting, no smoothing, no training. The only
 * arithmetic performed is a difference between two measured values, and it is
 * performed by `metrics.ts`.
 */

import { METRIC_DIRECTION, METRICS, type MetricKey } from '../config';
import { TOTAL_FIELDS, differencePct } from '../engines/metrics';
import {
  isDerivedMetric,
  isTotalField,
  observationValue,
  usableObservations,
  type HistoryMetric,
  type Observation,
  type ObservationSeries,
} from './observation';
import { capabilityRequirement, type HistoryCapability } from './capabilities';
import { daysBetween, periodLengthDays, type DatePeriod } from './period';

/* ---------------------------------------------------------------- *
 * The two refusals
 * ---------------------------------------------------------------- */

export type InsufficientHistory = {
  status: 'insufficient_history';
  capability: HistoryCapability;
  required: number;
  available: number;
  unit: string;
  /** The threshold's own stated reasoning, carried so the caller can show it. */
  reason: string;
};

export type NotImplemented = {
  status: 'not_implemented';
  capability: HistoryCapability;
  /** What must exist first. Never "coming soon". */
  requires: string;
};

/**
 * The gate every capability passes through.
 *
 * Checked BEFORE the implementation question, so a caller with one period is
 * told the honest, actionable thing — collect more data — rather than being
 * told the feature does not exist when it would not have helped them anyway.
 */
function gate(capability: HistoryCapability, available: number): InsufficientHistory | null {
  const requirement = capabilityRequirement(capability);
  if (available >= requirement.minimum) return null;
  return {
    status: 'insufficient_history',
    capability,
    required: requirement.minimum,
    available,
    unit: requirement.unit,
    reason: requirement.reasoning,
  };
}

function notImplemented(capability: HistoryCapability): NotImplemented {
  const requirement = capabilityRequirement(capability);
  return {
    status: 'not_implemented',
    capability,
    requires: requirement.blockedBy ?? 'Nothing: this capability is implemented.',
  };
}

/* ---------------------------------------------------------------- *
 * IMPLEMENTED: period-over-period change
 * ---------------------------------------------------------------- */

export type ChangeDirection = 'increase' | 'decrease' | 'unchanged';

/**
 * `not_assessable` for the five measured totals, deliberately.
 *
 * Spend rising is not good or bad; it is a decision. Only the metrics in
 * `METRIC_DIRECTION` have a direction the registry is willing to assert, and
 * guessing one for impressions or cost would turn a budget increase into a
 * finding.
 */
export type ChangeAssessment = 'favourable' | 'unfavourable' | 'neutral' | 'not_assessable';

export type PeriodOverPeriodChange = {
  status: 'computed';
  capability: 'period_over_period';
  metric: HistoryMetric;
  previous: { period: DatePeriod; value: number };
  current: { period: DatePeriod; value: number };
  /** current − previous, in the metric's own unit. */
  absolute: number;
  /** Null when the previous value is zero: a change from nothing has no percentage. */
  relativePct: number | null;
  direction: ChangeDirection;
  assessment: ChangeAssessment;
  /**
   * True when the periods are whole calendar months of different lengths.
   * Rates are unaffected; TOTALS are not, and a 31-to-28-day comparison moves
   * them by a tenth before anything in the account changes.
   */
  unequalCalendarLength: boolean;
  /**
   * Observations in the series sitting BETWEEN the two compared, because the
   * metric was missing in them. Zero is a true period-over-period change;
   * anything else is a comparison across a hole and the caller has to say so.
   */
  periodsSkipped: number;
  /** Calendar days between the two periods. Zero when they are adjacent. */
  gapDaysBetween: number;
};

export type NotComparable = {
  status: 'not_comparable';
  capability: 'period_over_period';
  metric: HistoryMetric;
  reason: string;
};

export type PeriodOverPeriodResult = PeriodOverPeriodChange | NotComparable | InsufficientHistory;

function assess(metric: HistoryMetric, direction: ChangeDirection): ChangeAssessment {
  if (direction === 'unchanged') return 'neutral';
  if (!isDerivedMetric(metric)) return 'not_assessable';
  const preferred = METRIC_DIRECTION[metric as MetricKey];
  if (preferred === 'higher_is_better') return direction === 'increase' ? 'favourable' : 'unfavourable';
  return direction === 'decrease' ? 'favourable' : 'unfavourable';
}

/**
 * The change between the two most recent periods that HAVE this metric.
 *
 * Note "that have this metric": a series of six months whose conversion
 * column was missing in the newest export has five usable CPA points, and the
 * comparison is between the newest two of those, not between the newest two
 * periods. The periods compared are stated in the result so the caller cannot
 * mislabel them.
 *
 * The series is already deduplicated, aligned and non-overlapping —
 * `buildSeries` refuses otherwise — so this function never has to decide
 * whether two periods are comparable. That decision was made upstream and
 * cannot be skipped.
 */
export function periodOverPeriod(series: ObservationSeries, metric: HistoryMetric): PeriodOverPeriodResult {
  if (!isTotalField(metric) && !isDerivedMetric(metric)) {
    // Not "insufficient history": no amount of data would make this metric
    // appear, and saying so would send the caller to collect more of it.
    return {
      status: 'not_comparable',
      capability: 'period_over_period',
      metric,
      reason: `"${String(metric)}" is not a measured total or a metric defined in the registry.`,
    };
  }

  const available = usableObservations(series, metric);
  const blocked = gate('period_over_period', available);
  if (blocked) return blocked;

  const usable: { observation: Observation; index: number }[] = [];
  series.observations.forEach((observation, index) => {
    const value = observationValue(observation, metric);
    if (value !== null && Number.isFinite(value)) usable.push({ observation, index });
  });

  const currentEntry = usable[usable.length - 1];
  const previousEntry = usable[usable.length - 2];
  if (currentEntry === undefined || previousEntry === undefined) {
    return {
      status: 'not_comparable',
      capability: 'period_over_period',
      metric,
      reason: 'Fewer than two periods carry a usable value for this metric.',
    };
  }

  const currentObservation = currentEntry.observation;
  const previousObservation = previousEntry.observation;
  const current = observationValue(currentObservation, metric);
  const previous = observationValue(previousObservation, metric);
  if (current === null || previous === null) {
    return {
      status: 'not_comparable',
      capability: 'period_over_period',
      metric,
      reason: 'The metric is not available in both periods, and a missing value is not treated as zero.',
    };
  }

  const absolute = current - previous;
  const direction: ChangeDirection = absolute > 0 ? 'increase' : absolute < 0 ? 'decrease' : 'unchanged';

  return {
    status: 'computed',
    capability: 'period_over_period',
    metric,
    previous: { period: previousObservation.period, value: previous },
    current: { period: currentObservation.period, value: current },
    absolute,
    // `metrics.ts` owns this formula, as it owns every other one.
    relativePct: differencePct(current, previous),
    direction,
    assessment: assess(metric, direction),
    unequalCalendarLength:
      series.alignment === 'calendar_month' &&
      periodLengthDays(currentObservation.period) !== periodLengthDays(previousObservation.period),
    periodsSkipped: currentEntry.index - previousEntry.index - 1,
    gapDaysBetween: daysBetween(previousObservation.period.end, currentObservation.period.start) - 1,
  };
}

/** Every metric a series could be compared on, including the ones that refuse. */
export function periodOverPeriodAll(series: ObservationSeries): PeriodOverPeriodResult[] {
  const metrics: HistoryMetric[] = [...TOTAL_FIELDS, ...METRICS];
  return metrics.map((metric) => periodOverPeriod(series, metric));
}

/* ---------------------------------------------------------------- *
 * DECLARED, NOT IMPLEMENTED
 * ---------------------------------------------------------------- *
 * Each type below describes the answer a future implementation must produce.
 * Each function below returns a refusal. The `computed` variants are reachable
 * by the type system and by nothing else, which is the honest state and is
 * asserted in tests so it stays that way.
 */

export type TrendComputed = {
  status: 'computed';
  capability: 'trend';
  metric: HistoryMetric;
  /** The fitting method, named. A slope with no stated model is a drawing. */
  model: string;
  slopePerPeriod: number;
  direction: ChangeDirection;
  /** Whatever the chosen test reports. Not optional in a real implementation. */
  significance: { test: string; pValue: number | null };
  periodsUsed: number;
};

export type TrendResult = TrendComputed | InsufficientHistory | NotImplemented;

export function analyzeTrend(series: ObservationSeries, metric: HistoryMetric): TrendResult {
  return gate('trend', usableObservations(series, metric)) ?? notImplemented('trend');
}

export type ChangePoint = {
  /** The period at which the level is said to change. */
  period: DatePeriod;
  beforeMean: number;
  afterMean: number;
  confidence: number;
};

export type ChangePointComputed = {
  status: 'computed';
  capability: 'change_point';
  metric: HistoryMetric;
  model: string;
  /** The rate the method was tuned to, stated rather than implied. */
  falsePositiveRate: number;
  changePoints: ChangePoint[];
};

export type ChangePointResult = ChangePointComputed | InsufficientHistory | NotImplemented;

export function detectChangePoints(series: ObservationSeries, metric: HistoryMetric): ChangePointResult {
  return gate('change_point', usableObservations(series, metric)) ?? notImplemented('change_point');
}

export type StatisticalAnomaly = {
  period: DatePeriod;
  value: number;
  expected: number;
  /** In whatever units the dispersion model uses. The model must name them. */
  deviation: number;
};

export type AnomalyComputed = {
  status: 'computed';
  capability: 'statistical_anomaly';
  metric: HistoryMetric;
  model: string;
  /** How day-of-week or month-of-year effects were removed before flagging. */
  seasonalityHandling: string;
  anomalies: StatisticalAnomaly[];
};

export type AnomalyResult = AnomalyComputed | InsufficientHistory | NotImplemented;

/**
 * Not to be confused with the detection engine's findings.
 *
 * Those are rule-based statements about one snapshot — "this campaign spends
 * and converts nothing" — and they are implemented and shipped. This is a
 * STATISTICAL claim about a value being unusual relative to its own history,
 * which needs a distribution the product has never observed.
 */
export function detectStatisticalAnomalies(series: ObservationSeries, metric: HistoryMetric): AnomalyResult {
  return gate('statistical_anomaly', usableObservations(series, metric)) ?? notImplemented('statistical_anomaly');
}

export type ForecastPoint = {
  period: DatePeriod;
  value: number;
  /** An interval, always. A point forecast with no interval overstates itself. */
  interval: { lower: number; upper: number; coverage: number };
};

export type ForecastComputed = {
  status: 'computed';
  capability: 'forecast';
  metric: HistoryMetric;
  model: string;
  /** What the model scored on held-out periods, and against which baseline. */
  validation: { method: string; error: number; baselineError: number; metric: string };
  points: ForecastPoint[];
};

export type ForecastResult = ForecastComputed | InsufficientHistory | NotImplemented;

export function forecastMetric(series: ObservationSeries, metric: HistoryMetric, _horizon: number): ForecastResult {
  return gate('forecast', usableObservations(series, metric)) ?? notImplemented('forecast');
}

export type CampaignCluster = {
  label: string;
  entityKeys: string[];
  /** The cluster's position, in the scaled feature space the model declares. */
  centroid: Record<string, number>;
};

export type ClusteringComputed = {
  status: 'computed';
  capability: 'clustering';
  model: string;
  distance: string;
  scaling: string;
  /** How much assignments move under resampling. Without it, clusters are a picture. */
  stability: { method: string; score: number };
  clusters: CampaignCluster[];
};

export type ClusteringResult = ClusteringComputed | InsufficientHistory | NotImplemented;

/**
 * Cross-sectional, not temporal: campaigns within one period, not one
 * campaign over time. The minimum is counted in CAMPAIGNS for that reason.
 */
export function clusterCampaigns(observations: readonly Observation[], _metrics: readonly HistoryMetric[]): ClusteringResult {
  const entities = new Set(observations.map((observation) => observation.entity.key));
  return gate('clustering', entities.size) ?? notImplemented('clustering');
}

export type PredictionComputed = {
  status: 'computed';
  capability: 'performance_prediction';
  /** What is being predicted, in words, including over what horizon. */
  target: string;
  value: number;
  interval: { lower: number; upper: number; coverage: number };
  model: { id: string; version: string; trainedAt: string };
  /** The baseline it beat, and by how much, on a held-out test set. */
  baseline: { id: string; error: number };
};

export type PredictionResult = PredictionComputed | InsufficientHistory | NotImplemented;

/**
 * The count of labelled training examples available to this product.
 *
 * It is zero because there is no training store, no labelled outcome and no
 * cross-account corpus. This constant is NOT a placeholder to be raised by
 * hand when someone wants the feature on: it must become a count read from a
 * real store, or stay zero. Editing it to a larger number would make
 * `predictPerformance` claim a model that does not exist.
 */
export const LABELLED_TRAINING_EXAMPLES = 0;

export type PredictionFeatures = Record<string, number | null>;

export function predictPerformance(_features: PredictionFeatures): PredictionResult {
  return gate('performance_prediction', LABELLED_TRAINING_EXAMPLES) ?? notImplemented('performance_prediction');
}
