/**
 * Direction-aware comparison of an actual metric against a matched benchmark.
 *
 * Two mistakes would make this module worse than useless:
 *   1. Coercing a missing metric to 0. A null CPA is "we do not know", not
 *      "zero cost per acquisition". Nothing here ever defaults a null.
 *   2. Getting direction backwards. A CPC below benchmark is GOOD; a CTR below
 *      benchmark is BAD. The sign of `differencePct` alone cannot tell you
 *      which — `METRIC_DIRECTION` does, and it is the only thing consulted.
 *
 * A number is never shown without its source. If the record's source is not in
 * the register, the comparison comes back unavailable rather than quoting an
 * unattributed figure.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * AND THE THIRD MISTAKE, WHICH WE SHIPPED
 * ──────────────────────────────────────────────────────────────────────────
 * Selecting Automotive returned the cross-industry CTR — 6.64%, the `other`
 * record — at `platform_market` precision, and the report printed it under an
 * Automotive heading. Nothing in the output said the number described every
 * vertical except, specifically, automotive. The match was found correctly and
 * described correctly; the description was simply never used.
 *
 * This module is now where that is decided. See
 * `ALLOW_CROSS_INDUSTRY_FALLBACK_WHEN_INDUSTRY_SUPPLIED` for the policy, and
 * `MatchedScope` for the fields that make a relaxed match impossible to
 * mistake for an industry match in the UI.
 */

import {
  MONEY_METRICS,
  METRIC_DIRECTION,
  METRICS,
  type BenchmarkComparison,
  type BenchmarkRecord,
  type BenchmarkSource,
  type CampaignType,
  type Market,
  type MatchPrecision,
  type MetricKey,
  type Platform,
} from '../contracts/audit';
import { benchmarkKeyFor, requiresSubcategory, sameCurrency } from '../config';
import { differencePct as percentageDifference, round } from '../engines/metrics';
import { diagnoseMiss, findBenchmark, industryWasRelaxed, type BenchmarkMatch } from './matching';

/** Inside this band in either direction we call it level, not better or worse. */
export const IN_LINE_TOLERANCE_PCT = 10;

/**
 * ──────────────────────────────────────────────────────────────────────────
 * THE INDUSTRY RELAXATION POLICY
 * ──────────────────────────────────────────────────────────────────────────
 * May a caller who NAMED an industry be answered with a number describing a
 * different one? No.
 *
 * The spec's rule is "do not force an industry into a broader category merely
 * to find a benchmark", and a cross-industry figure shown under an industry
 * heading is exactly that, done silently. A user who picked Automotive is
 * entitled to assume the 6.64% beside the word "Automotive" was measured on
 * automotive advertisers. It was not. "No benchmark for your industry" is a
 * worse-looking answer and a true one, and this product trades the first for
 * the second every time.
 *
 * The rule is asymmetric on purpose, and the asymmetry is the whole point:
 *   - industry SUPPLIED  → a `campaign_type` or `platform_market` match is
 *     refused, because both tiers answer with some other vertical's data.
 *     The result is `available: false`, reason `no_benchmark_for_industry`.
 *   - industry NOT SUPPLIED → the same `platform_market` match is returned.
 *     Nobody has been told it is industry-specific, no heading claims it is,
 *     and `precision: 'platform_market'` says what it is. An all-verticals
 *     figure offered as an all-verticals figure is honest.
 *
 * Flipping this to `true` restores the shipped bug. It is a named constant so
 * that doing so is a visible, reviewable, greppable act rather than an
 * accident of control flow.
 */
export const ALLOW_CROSS_INDUSTRY_FALLBACK_WHEN_INDUSTRY_SUPPLIED = false;

/**
 * A finer code than the contract's `reason`, naming which specific rule
 * produced an unavailable result.
 *
 * `reason` is the closed vocabulary the UI switches on; three different
 * situations legitimately collapse onto `no_benchmark_for_industry`, and a
 * log, a test or a support conversation needs to tell them apart.
 */
export const UNAVAILABLE_DETAILS = [
  /** A parent industry arrived without the subcategory its data is filed under. */
  'subcategory_required',
  /** A match existed but described a different industry. See the policy above. */
  'industry_relaxation_refused',
  /** A money record that does not state its own currency. Malformed, not comparable. */
  'benchmark_currency_missing',
] as const;
export type UnavailableDetail = (typeof UNAVAILABLE_DETAILS)[number];

/**
 * The scope of the record the number actually came from — not the scope that
 * was asked for.
 *
 * `precision` already says HOW FAR the cascade relaxed. These say WHAT it
 * landed on, which is what a UI needs to write the sentence "6.64% — all
 * verticals, Google Search" instead of printing the figure under a heading the
 * record never claimed.
 */
export type MatchedScope = {
  /** Industry slug of the matched record, e.g. `automotive-for-sale` or `other`. */
  matchedIndustry: string;
  /** Campaign type of the matched record. Null = the record is not campaign-specific. */
  matchedCampaignType: CampaignType | null;
};

/**
 * `BenchmarkComparison` plus the fields the contract does not carry yet.
 *
 * Structurally assignable to `BenchmarkComparison` in both branches — extra
 * properties on the available branch, one optional property on the
 * unavailable branch — so every existing consumer keeps compiling while the
 * orchestrator moves these into `contracts/audit.ts`.
 */
export type BenchmarkComparisonPlus =
  | (Extract<BenchmarkComparison, { available: true }> & MatchedScope)
  | (Extract<BenchmarkComparison, { available: false }> & { detail?: UnavailableDetail });

type UnavailableReason = Extract<BenchmarkComparison, { available: false }>['reason'];

/**
 * Optional context so a miss can be explained specifically ("nothing for
 * Pakistan" vs "nothing for your industry") instead of generically. Omit it
 * and the reason falls back to the safe, non-specific `no_benchmark_for_metric`.
 */
export type ComparisonContext = {
  records?: BenchmarkRecord[];
  market?: Market;
  platform?: Platform;
  /**
   * The industry as SELECTED. Resolved to a dataset key here, through the one
   * registry function, rather than being re-derived into a slug by hand.
   * Accepts an industry id, a subcategory id, or an alias.
   */
  industry?: string | null;
  /** Required when `industry` is a parent that files its data by subcategory. */
  subcategory?: string | null;
  /** Already-resolved dataset key, if the caller has one. See `resolveIndustryScope`. */
  benchmarkKey?: string | null;
  campaignType?: CampaignType | null;
  /**
   * The account's currency, as stated by the uploader. Null means unknown —
   * which is a real state, not a reason to assume one. Money metrics will not
   * be compared without it.
   */
  currency?: string | null;
};

/**
 * What a selection addresses in the dataset.
 *
 * The three states are genuinely different and the engine must not blur them:
 * nothing was selected; something was selected and names a key; something was
 * selected and names no key because the data is one level down.
 */
export type IndustryScope = {
  /** Did the caller name an industry at all? */
  supplied: boolean;
  /** Dataset slug to query, or null when the selection addresses none. */
  key: string | null;
  /** Set when the selection cannot address a key, so we refuse before searching. */
  blocked: UnavailableDetail | null;
};

/**
 * Resolve a selection to the dataset key the engine may query.
 *
 * Delegates to `benchmarkKeyFor`, which is the registry's own answer — this
 * module does not keep a second idea of what an industry slug is. The three
 * outcomes it has to distinguish:
 *
 *   - nothing selected            → `supplied: false`, cross-industry allowed
 *   - a key (industry or subcat.) → query it
 *   - a parent with subcategories → BLOCKED. `automotive` has no record of its
 *     own because a dealership's CPA and a workshop's CPA are not the same
 *     quantity. Guessing one, or averaging the pair, would hand half of
 *     automotive advertisers the other half's economics.
 *
 * Free text the taxonomy does not recognise is passed through as a key rather
 * than discarded: the dataset may legitimately carry a slug the taxonomy has
 * not caught up with. If it does not, the cascade relaxes, the policy above
 * refuses, and the user is told — which is the correct outcome either way.
 */
export function resolveIndustryScope(
  industry: string | null | undefined,
  subcategory?: string | null,
  benchmarkKey?: string | null,
): IndustryScope {
  // A caller that already resolved the key (`AuditContext.benchmarkKey`) is
  // taken at its word. Accepted alongside `industry` rather than instead of
  // it: a null key on its own cannot distinguish "nothing selected" from
  // "Automotive selected, subcategory missing", and those two must not share
  // an outcome — the first may be answered cross-industry, the second never.
  if (typeof benchmarkKey === 'string' && benchmarkKey.trim() !== '') {
    return { supplied: true, key: benchmarkKey.trim(), blocked: null };
  }

  const raw = typeof industry === 'string' ? industry.trim() : '';
  if (raw === '') return { supplied: false, key: null, blocked: null };

  const key = benchmarkKeyFor(raw, subcategory ?? null);
  if (key !== null) return { supplied: true, key, blocked: null };
  if (requiresSubcategory(raw)) return { supplied: true, key: null, blocked: 'subcategory_required' };
  return { supplied: true, key: raw, blocked: null };
}

function unavailable(
  metric: MetricKey,
  actual: number | null,
  reason: UnavailableReason,
  detail?: UnavailableDetail,
): BenchmarkComparisonPlus {
  const result: Extract<BenchmarkComparison, { available: false }> & { detail?: UnavailableDetail } = {
    available: false,
    metric,
    actual,
    reason,
  };
  if (detail) result.detail = detail;
  return result;
}

function reasonForMiss(metric: MetricKey, scope: IndustryScope, context?: ComparisonContext): UnavailableReason {
  if (!context || !Array.isArray(context.records) || !context.market || !context.platform) {
    return 'no_benchmark_for_metric';
  }
  return (
    diagnoseMiss(context.records, {
      market: context.market,
      platform: context.platform,
      // The resolved key, never the raw selection: diagnosing `automotive`
      // against a dataset that files it as two subcategories would report
      // "no data for your industry" when there is data for both halves.
      industry: scope.key,
      campaignType: context.campaignType ?? null,
      metric,
    }) ?? 'no_benchmark_for_metric'
  );
}

/**
 * `assessment` for a signed percentage difference from benchmark.
 * Everything direction-related lives here and nowhere else.
 */
export function assessDifference(metric: MetricKey, differencePct: number): 'better' | 'worse' | 'in_line' {
  if (Math.abs(differencePct) <= IN_LINE_TOLERANCE_PCT) return 'in_line';
  const higherIsBetter = METRIC_DIRECTION[metric] === 'higher_is_better';
  const above = differencePct > 0;
  return above === higherIsBetter ? 'better' : 'worse';
}

/**
 * Compare one metric.
 *
 * - `actual === null`    → unavailable / `metric_unavailable`. Never 0.
 * - subcategory required → unavailable. No parent-level guess exists.
 * - no match             → unavailable, with the most specific reason available.
 * - industry relaxed     → unavailable / `no_benchmark_for_industry`, per policy.
 * - source missing       → unavailable. An unattributed benchmark is not shippable.
 * - otherwise            → signed `differencePct`, direction-aware `assessment`,
 *                          and the matched record's own scope.
 */
export function compareToBenchmark(
  metric: MetricKey,
  actual: number | null,
  match: BenchmarkMatch | null,
  source: BenchmarkSource | undefined,
  context?: ComparisonContext,
): BenchmarkComparisonPlus {
  // 1. Do we even have the user's number? A null is a null.
  if (actual === null || actual === undefined || typeof actual !== 'number' || !Number.isFinite(actual)) {
    return unavailable(metric, null, 'metric_unavailable');
  }

  const scope = resolveIndustryScope(context?.industry, context?.subcategory, context?.benchmarkKey);

  // 2. A parent industry with no subcategory addresses no record. This is
  //    checked against the CONTEXT rather than the match, so a caller that
  //    found a record some other way still cannot slip a parent-level answer
  //    through this function.
  if (scope.blocked) {
    return unavailable(metric, actual, 'no_benchmark_for_industry', scope.blocked);
  }

  // 3. Did anything match, inside the market/platform boundary?
  if (!match || !match.record) {
    return unavailable(metric, actual, reasonForMiss(metric, scope, context));
  }

  const { record, precision } = match;

  // 4. THE AUTOMOTIVE GATE. The cascade found something, but at a tier that
  //    never tested the industry — so the record describes a different
  //    vertical. Refusing here, before attribution and before any arithmetic,
  //    means no cross-industry figure can reach a caller who named an industry
  //    by any route through this function.
  if (
    !ALLOW_CROSS_INDUSTRY_FALLBACK_WHEN_INDUSTRY_SUPPLIED &&
    scope.supplied &&
    industryWasRelaxed(precision)
  ) {
    return unavailable(metric, actual, 'no_benchmark_for_industry', 'industry_relaxation_refused');
  }

  // 5. A record whose confidence is `insufficient` is a record of a gap.
  if (record.confidence === 'insufficient') {
    return unavailable(metric, actual, reasonForMiss(metric, scope, context));
  }

  // 6. Attribution is not optional.
  if (!source || source.id !== record.sourceId) {
    return unavailable(metric, actual, 'no_benchmark_for_metric');
  }

  // 7. Money metrics must be in the same currency, and we must KNOW both
  //     sides. Comparing a PKR cost per click against a USD benchmark would be
  //     arithmetic on two different units — the numbers would divide cleanly
  //     and mean nothing. We do not convert, because a conversion needs a rate
  //     and a date, and inventing either would be exactly the fabrication this
  //     product refuses.
  if (MONEY_METRICS.includes(metric)) {
    const accountCurrency = context?.currency ?? null;
    if (!accountCurrency) return unavailable(metric, actual, 'currency_unknown');
    // A money record with no currency used to fall straight through this gate,
    // because the old check was `record.currency && …`. An unlabelled money
    // figure is not a dollar figure by default; it is unusable.
    if (!record.currency) {
      return unavailable(metric, actual, 'currency_unknown', 'benchmark_currency_missing');
    }
    if (!sameCurrency(record.currency, accountCurrency)) {
      return unavailable(metric, actual, 'currency_mismatch');
    }
  }

  // 8. A benchmark we cannot divide by is not a benchmark.
  const benchmark = record.value;
  if (typeof benchmark !== 'number' || !Number.isFinite(benchmark) || benchmark <= 0) {
    return unavailable(metric, actual, 'no_benchmark_for_metric');
  }

  // The shared calculation layer owns this arithmetic; it is the same
  // difference-from-reference used everywhere else in the product.
  const difference = round(percentageDifference(actual, benchmark), 2);
  if (difference === null) {
    return unavailable(metric, actual, 'no_benchmark_for_metric');
  }

  return {
    available: true,
    metric,
    actual,
    benchmark,
    differencePct: difference,
    assessment: assessDifference(metric, difference),
    precision,
    // What the number actually describes. Without these the UI can only show
    // the heading the user picked, which is how 6.64% came to be labelled
    // "Automotive".
    matchedIndustry: record.industry,
    matchedCampaignType: record.campaignType,
    source,
    currency: record.currency ?? null,
    datasetVersion: record.datasetVersion,
  };
}

export type SourceRegister = BenchmarkSource[] | ReadonlyArray<BenchmarkSource> | Map<string, BenchmarkSource>;

/** Normalise either shape of source register into a lookup. */
export function toSourceMap(sources: SourceRegister | undefined): Map<string, BenchmarkSource> {
  if (!sources) return new Map();
  if (sources instanceof Map) return sources;
  const map = new Map<string, BenchmarkSource>();
  for (const source of sources) {
    if (source && typeof source.id === 'string') map.set(source.id, source);
  }
  return map;
}

export type CompareAllInput = {
  market: Market;
  platform: Platform;
  /**
   * The industry as selected: an industry id, a subcategory id, or an alias.
   * Resolved to a dataset key through `benchmarkKeyFor` — callers do not
   * derive a slug themselves, which is how the taxonomy and the dataset drifted
   * apart in the first place. Pass `null` when none was selected.
   */
  industry: string | null;
  /** Required when `industry` is a parent that files its data by subcategory. */
  subcategory?: string | null;
  /** Already-resolved dataset key, if the caller has one. See `resolveIndustryScope`. */
  benchmarkKey?: string | null;
  campaignType: CampaignType | null;
  /** Actuals from the user's data. Missing or null ⇒ `metric_unavailable`. */
  actuals: Partial<Record<MetricKey, number | null>>;
  records: BenchmarkRecord[];
  sources: SourceRegister;
  /** Defaults to every metric in the contract. */
  metrics?: readonly MetricKey[];
  /** Null when the export did not state one. Never inferred from the market. */
  currency?: string | null;
};

/**
 * Compare a set of metrics in one pass. Always returns one entry per requested
 * metric — a missing comparison is represented, never omitted.
 *
 * Safe on an empty dataset: every entry comes back unavailable with a reason.
 */
export function compareAll(input: CompareAllInput): BenchmarkComparisonPlus[] {
  const metrics = input.metrics ?? METRICS;
  const records = Array.isArray(input.records) ? input.records : [];
  const sourceMap = toSourceMap(input.sources);
  const scope = resolveIndustryScope(input.industry, input.subcategory, input.benchmarkKey);
  const context: ComparisonContext = {
    records,
    market: input.market,
    platform: input.platform,
    industry: input.industry,
    subcategory: input.subcategory ?? null,
    benchmarkKey: input.benchmarkKey,
    campaignType: input.campaignType,
    currency: input.currency ?? null,
  };

  return metrics.map((metric) => {
    const rawActual = input.actuals?.[metric];
    const actual = typeof rawActual === 'number' && Number.isFinite(rawActual) ? rawActual : null;

    // Do not even search when we have no number to compare — it would only
    // produce a benchmark we then have to throw away.
    if (actual === null) return unavailable(metric, null, 'metric_unavailable');

    // Nor when the selection addresses no key at all. Searching would find the
    // cross-industry record and `compareToBenchmark` would refuse it anyway;
    // not searching makes that non-negotiable rather than merely reliable.
    if (scope.blocked) {
      return unavailable(metric, actual, 'no_benchmark_for_industry', scope.blocked);
    }

    const match = findBenchmark(records, {
      market: input.market,
      platform: input.platform,
      // The resolved dataset key, not the raw selection.
      industry: scope.key,
      campaignType: input.campaignType,
      metric,
    });
    const source = match ? sourceMap.get(match.record.sourceId) : undefined;
    return compareToBenchmark(metric, actual, match, source, context);
  });
}

/** Precision ordering for UI sorting / "how good was this match" messaging. */
export const PRECISION_RANK: Record<MatchPrecision, number> = {
  exact: 0,
  industry: 1,
  campaign_type: 2,
  platform_market: 3,
  unavailable: 4,
};
