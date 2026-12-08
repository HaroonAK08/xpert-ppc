/**
 * Is this comparison defensible in the first place?
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS
 * ──────────────────────────────────────────────────────────────────────────
 * The detection engine measures a campaign against "the rest of the account"
 * and prints the result as a judgement. The arithmetic is correct and the
 * judgement may not be: the rest of the account can be a different campaign
 * type, chasing a different objective, counting a different thing as a
 * conversion. "Cost per conversion is twice the rest of the account" is a true
 * sentence about a Display prospecting campaign sitting next to Brand Search,
 * and a useless one — the two were never buying the same thing.
 *
 * Nothing in the pipeline asked whether the comparison was fair before making
 * it. This module asks.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE HONEST PART
 * ──────────────────────────────────────────────────────────────────────────
 * A campaign-level CSV export does NOT carry objective, conversion definition,
 * attribution settings or funnel stage. Not "carries them inconsistently" —
 * the columns do not exist. So for a CSV source the correct answer to "do
 * these two campaigns share an objective?" is `unknown`, and the correct
 * verdict is `limited` with the sentence "the export does not state it".
 *
 * The tempting alternative is to treat silence as agreement and return
 * `accepted`, which reads better and asserts something nobody measured. Every
 * dimension below therefore has three outcomes, not two: match, mismatch and
 * unknown — and unknown never collapses into either of the others.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE SIX RULES, FROM THE SPEC
 * ──────────────────────────────────────────────────────────────────────────
 * 1. Never compare across currencies. There is no conversion step anywhere in
 *    this product and inventing one here would hide a rate nobody chose.
 * 2. Never SILENTLY compare different reporting periods. Stated-and-different
 *    is a rejection; same-export-so-same-window is a match and says why.
 * 3. Do not assume every campaign in an account shares an objective.
 * 4. An internal comparison is never presentable as an industry benchmark.
 * 5. Avoid arbitrary universal thresholds. Where one is used it is labelled
 *    `internal_heuristic`, using the same vocabulary the detection engine
 *    already publishes its thresholds in.
 * 6. Missing is not zero, and unavailable is not bad. An unknown dimension
 *    limits what may be claimed; it is not evidence against the account.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * STATUS
 * ──────────────────────────────────────────────────────────────────────────
 * NOT YET WIRED INTO THE PIPELINE. `detection.ts` does not call this. The
 * integration point is `DetectionInput.restOfAccount` — see
 * `assessRestOfAccountComparison` at the bottom, which is shaped to be called
 * from exactly there.
 *
 * Pure throughout: no I/O, no clock, no randomness, no arithmetic on the
 * account's figures. Same input, same verdict.
 */

import { MONEY_METRICS, type CampaignType, type MetricKey, type Platform } from '../config';
import { sameCurrency } from '../config/currencies';
import type { ThresholdKind } from '../contracts/audit';

/* ---------------------------------------------------------------- *
 * The verdict
 * ---------------------------------------------------------------- */

/**
 * `accepted` — every dimension that matters was checked and matched. The
 *   comparison may be stated plainly.
 * `limited` — nothing contradicts the comparison, and something needed to
 *   defend it is not in the data. It may be made WITH the disclosures
 *   attached, and never as a bare verdict.
 * `rejected` — a dimension that must match does not. The comparison is not
 *   made at all; it is not softened with a caveat.
 */
export const COMPARABILITY_VERDICTS = ['accepted', 'limited', 'rejected'] as const;
export type ComparabilityVerdict = (typeof COMPARABILITY_VERDICTS)[number];

/** Ordered worst-first, so combining verdicts is a max rather than a chain of ifs. */
const VERDICT_SEVERITY: Record<ComparabilityVerdict, number> = { accepted: 0, limited: 1, rejected: 2 };

export const COMPARABILITY_DIMENSIONS = [
  'platform',
  'campaign_type',
  'objective',
  'conversion_definition',
  'reporting_period',
  'currency',
  'data_completeness',
] as const;
export type ComparabilityDimension = (typeof COMPARABILITY_DIMENSIONS)[number];

/**
 * What the data said about one dimension.
 *
 * `unknown` is the load-bearing value and the reason this is not a boolean.
 * "The two sides disagree" and "the export never said" are different facts
 * with different consequences: the first blocks a comparison, the second
 * bounds what it may claim.
 */
export const DIMENSION_OUTCOMES = ['match', 'mismatch', 'unknown', 'not_applicable'] as const;
export type DimensionOutcome = (typeof DIMENSION_OUTCOMES)[number];

export type DimensionVerdict = {
  dimension: ComparabilityDimension;
  outcome: DimensionOutcome;
  /** The verdict this dimension alone would produce. */
  verdict: ComparabilityVerdict;
  /** One sentence, in the words the report should print. */
  reason: string;
  /**
   * What KIND of rule decided, in the vocabulary `detection.ts` already
   * publishes. `hard_constraint` means the comparison is impossible, not
   * merely unwise; `internal_heuristic` means we chose the line and say so.
   */
  kind: ThresholdKind;
  /** What the two sides actually said, for the audit trail. Null when unknown. */
  subjectValue: string | null;
  referenceValue: string | null;
};

/* ---------------------------------------------------------------- *
 * What a side of a comparison carries
 * ---------------------------------------------------------------- */

/**
 * Where a side's facts came from, which decides what it can possibly know.
 *
 * This is not decoration. A CSV side reports `null` for objective because the
 * file has no such column; an API side reporting `null` would mean the field
 * was requested and came back empty. The verdict is the same either way — the
 * difference is in the sentence, and a user told "the export does not state
 * the objective" knows what to do about it.
 */
export const COMPARABILITY_SOURCES = ['campaign_csv', 'platform_api', 'benchmark_dataset'] as const;
export type ComparabilitySource = (typeof COMPARABILITY_SOURCES)[number];

/** How a side describes the window its figures cover. */
export type ComparabilityPeriod = {
  /** ISO dates when known. Null means the side did not state the boundary. */
  start: string | null;
  end: string | null;
  /** Printable form, when one exists. */
  label?: string | null;
};

/**
 * One side of a comparison, described in terms of what it can actually assert.
 *
 * Every field below is nullable, and null always means "this side does not
 * state it" — never "it has none" and never a default. A richer source fills
 * more of them in and earns a stronger verdict; that is the whole mechanism by
 * which a future API adapter reaches `accepted` without this file changing.
 */
export type ComparabilitySide = {
  /** What to call this side in a sentence, e.g. "Brand Search" or "the rest of the account". */
  label: string;
  source: ComparabilitySource;
  platform: Platform | null;
  campaignType: CampaignType | null;
  /**
   * The campaign's bidding/marketing objective, e.g. "conversions",
   * "traffic", "awareness". A free string because neither platform's
   * objective list is stable and inventing an enum would force a mapping that
   * loses cases.
   */
  objective: string | null;
  /**
   * What this side counts as a conversion — the action, not the number.
   * Two campaigns both reporting "conversions" can be counting purchases and
   * page views, and the ratio between those is not a performance difference.
   */
  conversionDefinition: string | null;
  reportingPeriod: ComparabilityPeriod | null;
  /** ISO code. Null means the side never stated one; it is never inferred from a market. */
  currency: string | null;
  /**
   * The metric inputs this side actually has figures for. A comparison of a
   * metric whose inputs are absent on one side is not a weak comparison, it
   * is not a comparison.
   */
  available: {
    impressions?: boolean;
    clicks?: boolean;
    cost?: boolean;
    conversions?: boolean;
    conversionValue?: boolean;
  };
};

/**
 * What the caller intends to DO with the comparison.
 *
 * `internal` — "against the rest of this account".
 * `industry_benchmark` — "against the industry". Only a benchmark dataset may
 *   ever back this claim; see rule 4.
 */
export const COMPARISON_INTENTS = ['internal', 'industry_benchmark'] as const;
export type ComparisonIntent = (typeof COMPARISON_INTENTS)[number];

export type ComparabilityRequest = {
  subject: ComparabilitySide;
  reference: ComparabilitySide;
  /**
   * The metric being compared, or null for a comparison that is not about one
   * metric. It decides which dimensions are even relevant: a click-through
   * rate comparison does not care what either side counts as a conversion,
   * and saying it does would manufacture a caveat.
   */
  metric: MetricKey | null;
  intent: ComparisonIntent;
  /**
   * True when both sides were read out of the same export or the same API
   * pull. It is the only honest way to match reporting periods that neither
   * side states: one file covers one window, so two campaigns inside it cover
   * the same window whether or not the file names it.
   */
  sameSource?: boolean;
};

export type ComparabilityAssessment = {
  verdict: ComparabilityVerdict;
  /** One sentence naming what decided. Always populated, including when accepted. */
  reason: string;
  /**
   * The dimension that produced the verdict. Null when every dimension
   * matched, and null when the verdict came from the industry-benchmark
   * refusal below, which is a rule about the CLAIM rather than about any one
   * dimension of the data.
   */
  decidedBy: ComparabilityDimension | null;
  /** All seven, always, in COMPARABILITY_DIMENSIONS order. */
  dimensions: DimensionVerdict[];
  /**
   * What the comparison may be presented as. `nothing` means it must not be
   * shown at all, not shown with a warning.
   */
  presentableAs: 'internal_comparison' | 'industry_benchmark' | 'nothing';
  /**
   * Sentences that MUST travel with any claim built on this comparison. Empty
   * only when the verdict is `accepted`.
   */
  disclosures: string[];
  /** Every heuristic relied on, named, so none of them passes as a measurement. */
  heuristics: string[];
};

/* ---------------------------------------------------------------- *
 * Metric relevance — which dimensions a given metric actually depends on
 * ---------------------------------------------------------------- */

/**
 * Metrics whose value depends on what the account counts as a conversion.
 *
 * Derived from the formulas in the metric registry — these are exactly the
 * metrics with `conversions` or `conversionValue` on one side of the division.
 * A click-through rate does not move when the conversion definition changes,
 * so attaching a conversion-definition caveat to it would be noise.
 */
const OUTCOME_METRICS: readonly MetricKey[] = ['conversionRate', 'cpa', 'roas'];

/** The totals each metric divides, so completeness can be checked per metric. */
const METRIC_INPUTS: Record<MetricKey, readonly (keyof ComparabilitySide['available'])[]> = {
  ctr: ['clicks', 'impressions'],
  cpc: ['cost', 'clicks'],
  cpm: ['cost', 'impressions'],
  conversionRate: ['conversions', 'clicks'],
  cpa: ['cost', 'conversions'],
  roas: ['conversionValue', 'cost'],
};

/** Money is involved, so the currency has to be the same one. */
function dependsOnCurrency(metric: MetricKey | null): boolean {
  // Null metric means "we do not know what is being compared", and the safe
  // reading of that is that money might be, not that it is not.
  return metric === null || MONEY_METRICS.includes(metric);
}

function dependsOnOutcomeDefinition(metric: MetricKey | null): boolean {
  return metric === null || OUTCOME_METRICS.includes(metric);
}

/* ---------------------------------------------------------------- *
 * Phrasing
 * ---------------------------------------------------------------- */

/**
 * "The export does not state X" vs "the API did not return X".
 *
 * Same verdict, different remedy. Only the first one is something the user can
 * act on, and only by moving to a source that carries the field — which is why
 * the CSV sentence says so rather than sending them to re-export a column that
 * does not exist.
 */
function silenceOf(side: ComparabilitySide, field: string): string {
  switch (side.source) {
    case 'campaign_csv':
      return `the export does not state ${field}`;
    case 'platform_api':
      return `the platform did not report ${field} for ${side.label}`;
    case 'benchmark_dataset':
      return `the benchmark record does not state ${field}`;
  }
}

/** Both sides silent, said once rather than twice. */
function bothSilent(request: ComparabilityRequest, field: string): string {
  const { subject, reference } = request;
  if (subject.source === reference.source) return silenceOf(subject, field);
  return `${silenceOf(subject, field)}, and ${silenceOf(reference, field)}`;
}

function periodLabel(period: ComparabilityPeriod | null): string | null {
  if (!period) return null;
  if (period.label) return period.label;
  if (period.start && period.end) return `${period.start} to ${period.end}`;
  return period.start ?? period.end ?? null;
}

function samePeriod(a: ComparabilityPeriod | null, b: ComparabilityPeriod | null): boolean | null {
  if (!a || !b) return null;
  if (a.start === null || a.end === null || b.start === null || b.end === null) {
    const left = periodLabel(a);
    const right = periodLabel(b);
    return left !== null && right !== null ? left === right : null;
  }
  return a.start === b.start && a.end === b.end;
}

/* ---------------------------------------------------------------- *
 * The dimensions
 * ---------------------------------------------------------------- */

function platformDimension(request: ComparabilityRequest): DimensionVerdict {
  const { subject, reference } = request;
  const base = {
    dimension: 'platform' as const,
    kind: 'hard_constraint' as ThresholdKind,
    subjectValue: subject.platform,
    referenceValue: reference.platform,
  };

  if (subject.platform === null || reference.platform === null) {
    return {
      ...base,
      outcome: 'unknown',
      verdict: 'limited',
      reason: `Neither figure can be placed on a platform: ${bothSilent(request, 'which platform it came from')}. A Google search click and a Meta feed click are both "clicks" and are not the same event.`,
    };
  }

  if (subject.platform !== reference.platform) {
    return {
      ...base,
      outcome: 'mismatch',
      verdict: 'rejected',
      // Not a tuning decision. The registry records that the same metric name
      // means a different event on each platform, so the two numbers are not
      // measurements of one quantity.
      reason: `${subject.label} is ${subject.platform} and ${reference.label} is ${reference.platform}. The same metric name measures a different event on each, so the two figures are not measurements of one quantity.`,
    };
  }

  return {
    ...base,
    outcome: 'match',
    verdict: 'accepted',
    reason: `Both sides are ${subject.platform}.`,
  };
}

function campaignTypeDimension(request: ComparabilityRequest): DimensionVerdict {
  const { subject, reference } = request;
  const base = {
    dimension: 'campaign_type' as const,
    // We chose to call a type mismatch a limit rather than a block. Search and
    // Display economics genuinely differ, and the comparison is still worth
    // showing when it is labelled — that judgement is ours, so it is labelled.
    kind: 'internal_heuristic' as ThresholdKind,
    subjectValue: subject.campaignType,
    referenceValue: reference.campaignType,
  };

  if (subject.campaignType === null || reference.campaignType === null) {
    return {
      ...base,
      outcome: 'unknown',
      verdict: 'limited',
      reason: `Campaign type is not established on both sides: ${bothSilent(request, 'the campaign type')}. A Search campaign and a Display campaign in the same account buy traffic at prices that are not comparable.`,
    };
  }

  if (subject.campaignType !== reference.campaignType) {
    return {
      ...base,
      outcome: 'mismatch',
      verdict: 'limited',
      reason: `${subject.label} is a ${subject.campaignType} campaign and ${reference.label} is ${reference.campaignType}. The difference between them may be the campaign type rather than the performance, and this comparison cannot tell those apart.`,
    };
  }

  return {
    ...base,
    outcome: 'match',
    verdict: 'accepted',
    reason: `Both sides are ${subject.campaignType} campaigns.`,
  };
}

function objectiveDimension(request: ComparabilityRequest): DimensionVerdict {
  const { subject, reference, metric } = request;
  const base = {
    dimension: 'objective' as const,
    kind: 'hard_constraint' as ThresholdKind,
    subjectValue: subject.objective,
    referenceValue: reference.objective,
  };

  if (subject.objective === null || reference.objective === null) {
    return {
      ...base,
      outcome: 'unknown',
      verdict: 'limited',
      // Rule 3, stated as the thing it actually forbids: assuming.
      reason: `The objectives behind these figures are not established: ${bothSilent(request, 'the campaign objective')}. An account can hold an awareness campaign and a conversion campaign at once, and nothing here assumes they share a goal.`,
    };
  }

  if (subject.objective !== reference.objective) {
    return {
      ...base,
      outcome: 'mismatch',
      // A conversion-shaped metric compared across objectives is measuring two
      // different intentions; a cost-of-traffic metric is at least measuring
      // one quantity, badly matched.
      verdict: dependsOnOutcomeDefinition(metric) ? 'rejected' : 'limited',
      reason: `${subject.label} is optimised for ${subject.objective} and ${reference.label} for ${reference.objective}. ${
        dependsOnOutcomeDefinition(metric)
          ? 'A campaign that was never asked to convert will convert worse, and reporting that as underperformance would be reporting the instruction it was given.'
          : 'The gap between them includes the difference between what each was asked to do.'
      }`,
    };
  }

  return {
    ...base,
    outcome: 'match',
    verdict: 'accepted',
    reason: `Both sides are optimised for ${subject.objective}.`,
  };
}

function conversionDefinitionDimension(request: ComparabilityRequest): DimensionVerdict {
  const { subject, reference, metric } = request;
  const base = {
    dimension: 'conversion_definition' as const,
    kind: 'hard_constraint' as ThresholdKind,
    subjectValue: subject.conversionDefinition,
    referenceValue: reference.conversionDefinition,
  };

  // A click-through rate does not move when the conversion definition does.
  // Attaching the caveat anyway would teach readers to skip the caveats.
  if (!dependsOnOutcomeDefinition(metric)) {
    return {
      ...base,
      outcome: 'not_applicable',
      verdict: 'accepted',
      reason: `${metric} is not calculated from conversions, so what each side counts as one does not affect it.`,
    };
  }

  if (subject.conversionDefinition === null || reference.conversionDefinition === null) {
    return {
      ...base,
      outcome: 'unknown',
      verdict: 'limited',
      reason: `What each side counts as a conversion is not established: ${bothSilent(request, 'the conversion action, its attribution window or its count/unique setting')}. One campaign counting purchases and another counting page views both report "conversions", and the ratio between them is not a performance difference.`,
    };
  }

  if (subject.conversionDefinition !== reference.conversionDefinition) {
    return {
      ...base,
      outcome: 'mismatch',
      verdict: 'rejected',
      reason: `${subject.label} counts ${subject.conversionDefinition} as a conversion and ${reference.label} counts ${reference.conversionDefinition}. These are counts of different events, so a ratio between them is arithmetic rather than a comparison.`,
    };
  }

  return {
    ...base,
    outcome: 'match',
    verdict: 'accepted',
    reason: `Both sides count ${subject.conversionDefinition} as a conversion.`,
  };
}

function reportingPeriodDimension(request: ComparabilityRequest): DimensionVerdict {
  const { subject, reference } = request;
  const base = {
    dimension: 'reporting_period' as const,
    kind: 'hard_constraint' as ThresholdKind,
    subjectValue: periodLabel(subject.reportingPeriod),
    referenceValue: periodLabel(reference.reportingPeriod),
  };

  const same = samePeriod(subject.reportingPeriod, reference.reportingPeriod);

  if (same === true) {
    return {
      ...base,
      outcome: 'match',
      verdict: 'accepted',
      reason: `Both sides cover ${periodLabel(subject.reportingPeriod)}.`,
    };
  }

  if (same === false) {
    return {
      ...base,
      outcome: 'mismatch',
      verdict: 'rejected',
      // Rule 2. The word in the spec is "silently", and the way not to do it
      // silently is not to do it.
      reason: `${subject.label} covers ${periodLabel(subject.reportingPeriod)} and ${reference.label} covers ${periodLabel(
        reference.reportingPeriod,
      )}. Seasonality, budget changes and auction pressure all move between windows, so the difference is not attributable to the campaigns.`,
    };
  }

  // Neither side names a window. Shared provenance still settles it: one
  // export covers one period, so two campaigns inside it cover the same one
  // even when the file never says which.
  if (request.sameSource) {
    return {
      ...base,
      outcome: 'match',
      verdict: 'accepted',
      reason: `Both sides were read from the same export, so they cover the same window${
        periodLabel(subject.reportingPeriod) === null ? ', even though the file does not name it' : ''
      }.`,
    };
  }

  return {
    ...base,
    outcome: 'unknown',
    verdict: 'limited',
    reason: `The windows these figures cover are not established: ${bothSilent(request, 'the reporting period')}, and they did not come from one source. Two figures from different months are not evidence about each other.`,
  };
}

function currencyDimension(request: ComparabilityRequest): DimensionVerdict {
  const { subject, reference, metric } = request;
  const base = {
    dimension: 'currency' as const,
    kind: 'hard_constraint' as ThresholdKind,
    subjectValue: subject.currency,
    referenceValue: reference.currency,
  };

  if (!dependsOnCurrency(metric)) {
    return {
      ...base,
      outcome: 'not_applicable',
      verdict: 'accepted',
      reason: `${metric} is a ratio, not an amount of money, so it carries no currency.`,
    };
  }

  if (subject.currency === null || reference.currency === null) {
    // Same source and neither stated it: one file is one currency, so the two
    // sides are at least in the SAME unknown unit. That is enough to subtract
    // them and not enough to publish the figure beside a benchmark.
    if (request.sameSource && subject.currency === null && reference.currency === null) {
      return {
        ...base,
        outcome: 'unknown',
        verdict: 'limited',
        reason: `Neither side states a currency, but both were read from the same export, so they are in the same unit whatever it is. The difference between them holds; the amounts cannot be set beside any figure from outside this file.`,
      };
    }
    return {
      ...base,
      outcome: 'unknown',
      verdict: 'limited',
      reason: `The currency is not established on both sides: ${bothSilent(request, 'which currency its cost figures are in')}. Money figures in unknown units cannot be set against each other.`,
    };
  }

  if (!sameCurrency(subject.currency, reference.currency)) {
    return {
      ...base,
      outcome: 'mismatch',
      verdict: 'rejected',
      // Rule 1. There is no conversion step anywhere in this product, and
      // adding one here would bury an exchange rate nobody chose inside a
      // performance verdict.
      reason: `${subject.label} is in ${subject.currency} and ${reference.label} is in ${reference.currency}. We do not convert between currencies, so these amounts are never compared.`,
    };
  }

  return {
    ...base,
    outcome: 'match',
    verdict: 'accepted',
    reason: `Both sides are in ${subject.currency}.`,
  };
}

/** Which of a metric's inputs a side is missing. */
function missingInputs(side: ComparabilitySide, metric: MetricKey | null): string[] {
  if (metric === null) return [];
  return METRIC_INPUTS[metric].filter((input) => side.available[input] !== true);
}

function dataCompletenessDimension(request: ComparabilityRequest): DimensionVerdict {
  const { subject, reference, metric } = request;
  const base = {
    dimension: 'data_completeness' as const,
    kind: 'mathematical' as ThresholdKind,
    subjectValue: null,
    referenceValue: null,
  };

  if (metric === null) {
    return {
      ...base,
      outcome: 'unknown',
      verdict: 'limited',
      reason: 'No metric was named for this comparison, so which figures it needs — and whether both sides carry them — cannot be checked.',
    };
  }

  const subjectMissing = missingInputs(subject, metric);
  const referenceMissing = missingInputs(reference, metric);

  if (subjectMissing.length === 0 && referenceMissing.length === 0) {
    return {
      ...base,
      outcome: 'match',
      verdict: 'accepted',
      reason: `Both sides carry the ${METRIC_INPUTS[metric].join(' and ')} that ${metric} divides.`,
      subjectValue: METRIC_INPUTS[metric].join(', '),
      referenceValue: METRIC_INPUTS[metric].join(', '),
    };
  }

  return {
    ...base,
    outcome: 'mismatch',
    // Not a judgement call: one side has no figure, so there is no second
    // number to compare the first against. Missing is not zero, and a zero
    // substituted here would read as a catastrophic result.
    verdict: 'rejected',
    reason: `${metric} cannot be formed on both sides: ${[
      subjectMissing.length > 0 ? `${subject.label} is missing ${subjectMissing.join(' and ')}` : null,
      referenceMissing.length > 0 ? `${reference.label} is missing ${referenceMissing.join(' and ')}` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(', and ')}. A missing figure is not a figure of zero.`,
    subjectValue: subjectMissing.join(', ') || null,
    referenceValue: referenceMissing.join(', ') || null,
  };
}

/* ---------------------------------------------------------------- *
 * The assessment
 * ---------------------------------------------------------------- */

/**
 * Rule 4, checked before anything else.
 *
 * An internal comparison dressed as an industry benchmark is the most
 * damaging thing this module can prevent: "your cost per conversion is above
 * average" where the average is four of the advertiser's own campaigns is a
 * sentence that sounds like outside evidence and contains none. No arrangement
 * of the other dimensions rescues it, so it is tested first and separately.
 */
function benchmarkClaimRefusal(request: ComparabilityRequest): string | null {
  if (request.intent !== 'industry_benchmark') return null;
  // The SUBJECT is expected to be the account — that is what is being
  // benchmarked. It is the REFERENCE that has to be published research, and
  // the failure mode this guards is the reference quietly being four of the
  // advertiser's own campaigns.
  if (request.reference.source === 'benchmark_dataset') return null;
  return `The figure being compared against — ${request.reference.label} — comes from the account being audited, not from published research. It can be stated as a comparison within the account and never as an industry benchmark.`;
}

const PRESENTABLE: Record<ComparisonIntent, ComparabilityAssessment['presentableAs']> = {
  internal: 'internal_comparison',
  industry_benchmark: 'industry_benchmark',
};

/**
 * Decide whether a comparison may be made, and what must be said if it is.
 *
 * Pure. The verdict is the worst of the seven dimension verdicts, with one
 * override: a comparison presented as an industry benchmark that is not backed
 * by a benchmark dataset is rejected regardless of how well the rest lines up.
 *
 * Worst-wins rather than a score. A scored comparability index would be a
 * weighted formula over seven incommensurable facts, and there is no defensible
 * weight for "wrong currency" against "campaign type unknown" — one of those
 * makes the comparison impossible and the other makes it imprecise.
 */
export function assessComparability(request: ComparabilityRequest): ComparabilityAssessment {
  const dimensions: DimensionVerdict[] = [
    platformDimension(request),
    campaignTypeDimension(request),
    objectiveDimension(request),
    conversionDefinitionDimension(request),
    reportingPeriodDimension(request),
    currencyDimension(request),
    dataCompletenessDimension(request),
  ];

  const refusal = benchmarkClaimRefusal(request);

  const worst = dimensions.reduce<DimensionVerdict | null>(
    (chosen, candidate) =>
      chosen === null || VERDICT_SEVERITY[candidate.verdict] > VERDICT_SEVERITY[chosen.verdict] ? candidate : chosen,
    null,
  );

  const dimensionVerdict = worst?.verdict ?? 'accepted';
  const verdict: ComparabilityVerdict = refusal !== null ? 'rejected' : dimensionVerdict;

  const blocking = dimensions.filter((dimension) => dimension.verdict === 'rejected');
  const limiting = dimensions.filter((dimension) => dimension.verdict === 'limited');

  const decidedBy =
    refusal !== null ? null : verdict === 'accepted' ? null : (blocking[0] ?? limiting[0] ?? null)?.dimension ?? null;

  const reason =
    refusal !== null
      ? refusal
      : verdict === 'rejected'
        ? blocking.map((dimension) => dimension.reason).join(' ')
        : verdict === 'limited'
          ? `This comparison can be made but not relied on as a verdict: ${limiting
              .map((dimension) => dimension.reason)
              .join(' ')}`
          : 'Every dimension that bears on this comparison was checked and matched, so the two figures measure the same quantity over the same window in the same unit.';

  return {
    verdict,
    reason,
    decidedBy,
    dimensions,
    presentableAs: verdict === 'rejected' ? 'nothing' : PRESENTABLE[request.intent],
    // Attached to the claim, not to the engine's logs. A limit nobody prints
    // is a limit nobody knows about.
    disclosures:
      verdict === 'accepted' ? [] : (refusal !== null ? [refusal] : []).concat(limiting.map((d) => d.reason)),
    heuristics: dimensions
      .filter((dimension) => dimension.kind === 'internal_heuristic' && dimension.outcome !== 'match')
      .map((dimension) => `${dimension.dimension}: chosen by us, not derived from this account or from published research.`),
  };
}

/* ---------------------------------------------------------------- *
 * The CSV case, built once
 * ---------------------------------------------------------------- */

/**
 * A side of a comparison as a campaign-level CSV can describe it.
 *
 * Four fields are hard-coded to null and that is the point of the function:
 * `objective`, `conversionDefinition`, attribution and funnel stage are not
 * columns in any campaign-level export from either platform. A caller cannot
 * accidentally supply them here, so a CSV-backed comparison cannot accidentally
 * claim them.
 *
 * The consequence, stated plainly: a CSV comparison tops out at `limited`.
 * That is the honest ceiling, not a bug to be tuned away.
 */
export function csvSide(input: {
  label: string;
  platform: Platform;
  /** Only if the export actually carried it. Google's does not. */
  campaignType?: CampaignType | null;
  reportingPeriod?: ComparabilityPeriod | null;
  /** The currency the FILE states, never one inferred from the market. */
  currency?: string | null;
  available: ComparabilitySide['available'];
}): ComparabilitySide {
  return {
    label: input.label,
    source: 'campaign_csv',
    platform: input.platform,
    campaignType: input.campaignType ?? null,
    // Not in the export. See the note above — these are nulls by construction.
    objective: null,
    conversionDefinition: null,
    reportingPeriod: input.reportingPeriod ?? null,
    currency: input.currency ?? null,
    available: input.available,
  };
}

/**
 * THE INTEGRATION POINT.
 *
 * Shaped for the one comparison the detection engine makes over and over:
 * one campaign against `DetectionInput.restOfAccount(name)`. Both sides come
 * out of the same parse, so `sameSource` is true and the reporting period and
 * currency dimensions settle themselves correctly without either side naming
 * a window.
 *
 * NOT CALLED BY THE PIPELINE YET. `detection.ts` is owned elsewhere this
 * round; wiring is a separate change.
 */
export function assessRestOfAccountComparison(input: {
  campaignLabel: string;
  platform: Platform;
  metric: MetricKey;
  /** From `ParsedReport.reportingPeriod`, when the file stated one. */
  reportingPeriod?: ComparabilityPeriod | null;
  /** From the resolved audit context or the export's own declaration. */
  currency?: string | null;
  /** Which of the metric's inputs the campaign has a figure for. */
  campaignAvailable: ComparabilitySide['available'];
  /** The same, for the rest of the account. */
  restAvailable: ComparabilitySide['available'];
  /** Only when a source outside the CSV established it. */
  campaignType?: CampaignType | null;
  restCampaignType?: CampaignType | null;
}): ComparabilityAssessment {
  return assessComparability({
    subject: csvSide({
      label: input.campaignLabel,
      platform: input.platform,
      campaignType: input.campaignType ?? null,
      reportingPeriod: input.reportingPeriod ?? null,
      currency: input.currency ?? null,
      available: input.campaignAvailable,
    }),
    reference: csvSide({
      label: 'the rest of the account',
      platform: input.platform,
      campaignType: input.restCampaignType ?? null,
      reportingPeriod: input.reportingPeriod ?? null,
      currency: input.currency ?? null,
      available: input.restAvailable,
    }),
    metric: input.metric,
    intent: 'internal',
    sameSource: true,
  });
}
