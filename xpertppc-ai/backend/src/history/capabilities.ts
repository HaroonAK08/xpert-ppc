/**
 * What history would have to contain before each capability means anything.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THESE ARE DATA, NOT `if` STATEMENTS
 * ──────────────────────────────────────────────────────────────────────────
 * A minimum-observation threshold buried in a function is a number nobody can
 * audit and everybody can lower. Here each one carries its own reasoning and
 * says whether it is arithmetic or a judgement call, so the argument for it
 * can be read and disagreed with — and so a report can print "a trend needs
 * 6 periods; you have 1" instead of drawing a line through one point.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ARITHMETIC vs JUDGEMENT
 * ──────────────────────────────────────────────────────────────────────────
 * `arithmetic` — the number follows from the operation. A difference needs
 *   two values because subtraction takes two operands. There is nothing to
 *   argue about.
 * `judgement` — a defensible choice, not a derived constant. Someone else
 *   could pick a different number and be equally right. Every one of these is
 *   labelled, because an unlabelled judgement call reads as a finding.
 *
 * None of these thresholds was fitted to data. There is no data.
 */

export const HISTORY_CAPABILITIES = [
  'period_over_period',
  'trend',
  'change_point',
  'statistical_anomaly',
  'forecast',
  'clustering',
  'performance_prediction',
] as const;

export type HistoryCapability = (typeof HISTORY_CAPABILITIES)[number];

/** What the minimum is counted in. Conflating these is how a 5-campaign account gets clustered. */
export type RequirementUnit = 'observations' | 'entities' | 'labelled_examples';

export type ThresholdBasis = 'arithmetic' | 'judgement';

export type CapabilityRequirement = {
  id: HistoryCapability;
  label: string;
  /** Minimum USABLE points — nulls do not count towards it. */
  minimum: number;
  unit: RequirementUnit;
  basis: ThresholdBasis;
  /** Why this number and not another. Printed wherever the threshold bites. */
  reasoning: string;
  implemented: boolean;
  /** What must exist before it could be. Null only when it already is. */
  blockedBy: string | null;
};

export const CAPABILITY_REQUIREMENTS: readonly CapabilityRequirement[] = [
  {
    id: 'period_over_period',
    label: 'Period-over-period change',
    minimum: 2,
    unit: 'observations',
    basis: 'arithmetic',
    reasoning:
      'Subtraction takes two operands. With two aligned, non-overlapping periods the change is arithmetic ' +
      'on measured values: no model, no distribution, no assumption about what happens between them. ' +
      'It is the only capability here that the data genuinely supports today.',
    implemented: true,
    blockedBy: null,
  },
  {
    id: 'trend',
    label: 'Trend direction and rate',
    minimum: 6,
    unit: 'observations',
    basis: 'judgement',
    reasoning:
      'JUDGEMENT CALL. With three points one unusual month dictates the slope entirely; six leaves a single ' +
      'outlier outvoted. Six is not a derived number — it is the smallest count at which a line is not ' +
      'simply a drawing of the two endpoints. Even at six, monthly advertising data confounds trend with ' +
      'season: six months ending in December is a Christmas slope, not a trajectory.',
    implemented: false,
    blockedBy:
      'No stated model. A slope needs a fitting method (OLS is wrong for a series with one outlier; ' +
      'Theil–Sen is more defensible) and a significance test, and both need to be chosen and written down ' +
      'rather than picked by whoever implements it.',
  },
  {
    id: 'change_point',
    label: 'Change-point detection',
    minimum: 8,
    unit: 'observations',
    basis: 'judgement',
    reasoning:
      'JUDGEMENT CALL. A change-point test compares the segment before a candidate point with the segment ' +
      'after it. Below four points a side, the variance estimate for a segment is dominated by its own ' +
      'sampling error, so the test finds a "change" wherever the shorter side happens to be quiet. Eight is ' +
      'the floor that allows four and four; it is not a count at which the test becomes reliable.',
    implemented: false,
    blockedBy:
      'No stated model and no stated false-positive rate. Any change-point method needs a null hypothesis ' +
      'to reject, and an advertising series violates the usual ones — independent, identically distributed, ' +
      'constant variance — on every count.',
  },
  {
    id: 'statistical_anomaly',
    label: 'Statistical anomaly detection',
    minimum: 12,
    unit: 'observations',
    basis: 'judgement',
    reasoning:
      'JUDGEMENT CALL. Flagging an outlier means estimating dispersion, and the standard error of a standard ' +
      'deviation from under a dozen points is large enough that the band is effectively arbitrary — the ' +
      'threshold would move as much as the data. Twelve also gives a daily series fewer than two weekly ' +
      'cycles, which is still not enough: advertising is strongly day-of-week seasonal, so a daily detector ' +
      'needs cycles, not points.',
    implemented: false,
    blockedBy:
      'No stated dispersion model and no seasonality handling. A z-score on a weekly-seasonal series flags ' +
      'every Sunday.',
  },
  {
    id: 'forecast',
    label: 'Forecasting',
    minimum: 24,
    unit: 'observations',
    basis: 'judgement',
    reasoning:
      'JUDGEMENT CALL. On a monthly series, 24 points is two annual cycles — the minimum at which annual ' +
      'seasonality can be estimated at all rather than assumed away, and even then from exactly two ' +
      'observations of each month. This is a floor for the arithmetic to be possible, not a count at which ' +
      'a forecast becomes trustworthy.',
    implemented: false,
    blockedBy:
      'No validation. A forecast that has not been checked against held-out periods is a chart, not a ' +
      'prediction, and there are no held-out periods because there are no periods.',
  },
  {
    id: 'clustering',
    label: 'Campaign clustering',
    minimum: 20,
    unit: 'entities',
    basis: 'judgement',
    reasoning:
      'JUDGEMENT CALL, and counted in CAMPAIGNS, not periods — clustering here is cross-sectional. Below ' +
      'roughly twenty campaigns the cluster assignments change when any single campaign is removed, which ' +
      'makes them a description of the noise. An account with five campaigns is better served by listing ' +
      'the five.',
    implemented: false,
    blockedBy:
      'No stated distance metric and no stated scaling. Clustering campaigns on raw CPA and impressions ' +
      'clusters them on impressions, because it is three orders of magnitude larger; the scaling decision ' +
      'IS the result, and it has not been made.',
  },
  {
    id: 'performance_prediction',
    label: 'Performance prediction',
    minimum: 500,
    unit: 'labelled_examples',
    basis: 'judgement',
    reasoning:
      'JUDGEMENT CALL, and a floor for a toy rather than a target. 500 labelled entity-periods, from ' +
      'accounts that do not share periods, is roughly the point at which a held-out test set of 100 is ' +
      'large enough for an accuracy figure to have a confidence interval narrower than the effect being ' +
      'claimed. The product currently has zero.',
    implemented: false,
    blockedBy:
      'No training data of any kind. No labelled outcomes, no store, no cross-account corpus. See ' +
      'HISTORICAL_AND_ML.md for what would have to be collected first.',
  },
];

const BY_ID = new Map(CAPABILITY_REQUIREMENTS.map((requirement) => [requirement.id, requirement]));

export function capabilityRequirement(capability: HistoryCapability): CapabilityRequirement {
  const requirement = BY_ID.get(capability);
  if (!requirement) {
    // Unreachable while the union and the table are built from one list, which
    // is the point of asserting it rather than returning a default.
    throw new Error(`No requirement is declared for capability "${capability}".`);
  }
  return requirement;
}

export type CapabilityReadiness = {
  capability: HistoryCapability;
  required: number;
  available: number;
  unit: RequirementUnit;
  /** True only when there is enough data. Says nothing about whether it is implemented. */
  hasEnoughData: boolean;
  implemented: boolean;
};

export function capabilityReadiness(capability: HistoryCapability, available: number): CapabilityReadiness {
  const requirement = capabilityRequirement(capability);
  return {
    capability,
    required: requirement.minimum,
    available,
    unit: requirement.unit,
    hasEnoughData: available >= requirement.minimum,
    implemented: requirement.implemented,
  };
}

export function implementedCapabilities(): HistoryCapability[] {
  return CAPABILITY_REQUIREMENTS.filter((requirement) => requirement.implemented).map((requirement) => requirement.id);
}
