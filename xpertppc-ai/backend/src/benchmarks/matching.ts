/**
 * The matching cascade.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE RULE THAT MUST NOT BEND
 * ──────────────────────────────────────────────────────────────────────────
 * `market` and `platform` are NEVER relaxed. A Pakistan query must never be
 * answered with a `global_us` record; a Meta query must never be answered with
 * a `google_ads` record. Industry and campaign type may be relaxed, and when
 * they are we say so via `MatchPrecision` — the user sees exactly how close
 * the match was. Crossing the market or platform boundary would silently hand
 * an advertiser someone else's economics, which is the one failure this
 * product cannot have.
 *
 * Structurally enforced: every tier below draws from `inScope`, a list built
 * once by an equality filter on market + platform + metric. No tier re-reads
 * `records`, so there is no code path that can widen it.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT THIS MODULE DOES NOT DECIDE
 * ──────────────────────────────────────────────────────────────────────────
 * It reports how far it had to relax; it does not decide whether that
 * relaxation is acceptable to show a user. That policy lives in
 * `comparison.ts` (`ALLOW_CROSS_INDUSTRY_FALLBACK_WHEN_INDUSTRY_SUPPLIED`),
 * because it is a product rule, not a search rule.
 *
 * The failure that made the distinction matter: selecting Automotive — which
 * had no record of its own — relaxed to the `platform_market` tier and
 * returned the cross-industry CTR of 6.64%. The tier was computed correctly
 * and then dropped on the floor, so the report printed someone else's number
 * under an Automotive heading. Callers must consult `industryWasRelaxed`.
 */

import type {
  BenchmarkRecord,
  CampaignType,
  Market,
  MatchPrecision,
  MetricKey,
  Platform,
} from '../contracts/audit';
import { OTHER_INDUSTRY_SLUG, normalizeIndustrySlug, resolveIndustrySlug } from './taxonomy';

export type BenchmarkQuery = {
  market: Market;
  platform: Platform;
  industry: string | null;
  campaignType: CampaignType | null;
  metric: MetricKey;
};

export type BenchmarkMatch = {
  record: BenchmarkRecord;
  precision: MatchPrecision;
};

/** Precision tiers in cascade order. `unavailable` is the absence of a match. */
export const CASCADE: readonly Exclude<MatchPrecision, 'unavailable'>[] = [
  'exact',
  'industry',
  'campaign_type',
  'platform_market',
];

/**
 * Did this tier answer with a record describing a DIFFERENT industry than the
 * one asked for?
 *
 * `exact` and `industry` both tested the industry and found it. The other two
 * tiers did not test it at all, so whatever they return describes some other
 * vertical — usually the cross-industry aggregate. One predicate, used by both
 * `comparison.ts` and `index.ts`, so the two cannot drift into disagreeing
 * about what counts as a relaxed match.
 */
export function industryWasRelaxed(precision: MatchPrecision): boolean {
  return precision === 'campaign_type' || precision === 'platform_market';
}

/**
 * What happens when two records share a market/platform/industry/campaign
 * type/metric key but cite different sources.
 *
 * They are NEVER averaged, blended or reconciled. Two published medians over
 * two different samples do not combine into a third median, and a mean of the
 * two would be a figure no source published and no methodology supports —
 * with no honest way to attribute it. `pickBest` selects exactly one record
 * and that record keeps its own `sourceId`, which `compareToBenchmark` then
 * requires to resolve before any number is shown.
 *
 * The selection order, in full:
 *   1. `verified` before `indicative` (mandated: confidence outranks everything)
 *   2. the record whose scope matches what the tier actually claims
 *   3. earlier in the dataset wins — stable, and the dataset is hand-ordered
 *      so the preferred edition of a source is listed first
 *
 * Step 3 is the one that resolves a genuine source conflict, and it is blunt.
 * `validateBenchmarkDataset` therefore reports duplicate keys as a dataset
 * defect, so a conflict is caught at build time rather than settled silently
 * by list order at query time.
 */
export const SOURCE_CONFLICT_POLICY = 'single_record_wins_never_averaged' as const;

/**
 * Compare a record's industry to a query's industry through one normaliser.
 * A record stores a taxonomy slug; a query may carry free text from a form.
 */
function sameIndustry(recordIndustry: string, queryIndustry: string): boolean {
  const a = resolveIndustrySlug(recordIndustry) ?? normalizeIndustrySlug(recordIndustry);
  const b = resolveIndustrySlug(queryIndustry) ?? normalizeIndustrySlug(queryIndustry);
  return a !== null && b !== null && a === b;
}

function isCrossIndustry(recordIndustry: string): boolean {
  return (resolveIndustrySlug(recordIndustry) ?? normalizeIndustrySlug(recordIndustry)) === OTHER_INDUSTRY_SLUG;
}

/** A record we are willing to show a number from. */
function isUsable(record: BenchmarkRecord): boolean {
  // `insufficient` means the research agent looked and could not substantiate
  // the figure. It exists as a record of the gap, not as a number to publish.
  if (record.confidence === 'insufficient') return false;
  return typeof record.value === 'number' && Number.isFinite(record.value);
}

function confidenceRank(record: BenchmarkRecord): number {
  return record.confidence === 'verified' ? 0 : 1;
}

type Tiebreak = {
  /** This tier relaxed campaign type, so a non-campaign-specific record fits better. */
  preferNullCampaignType: boolean;
  /** This tier relaxed industry, so a cross-industry aggregate fits better. */
  preferCrossIndustry: boolean;
};

/**
 * Pick the single best candidate at one precision tier.
 *
 * Order: verified before indicative (mandated), then the record whose scope
 * matches what the tier actually claims — at `campaign_type` precision an
 * all-industries record is a more honest answer than one scoped to an
 * unrelated vertical. Ties resolve by dataset order, so results are stable.
 */
function pickBest(candidates: BenchmarkRecord[], tiebreak: Tiebreak): BenchmarkRecord | null {
  let best: BenchmarkRecord | null = null;
  let bestRank: [number, number] | null = null;

  for (const record of candidates) {
    const generality =
      (tiebreak.preferNullCampaignType && record.campaignType === null ? 0 : 1) +
      (tiebreak.preferCrossIndustry && isCrossIndustry(record.industry) ? 0 : 1);
    const rank: [number, number] = [confidenceRank(record), generality];

    // Strictly-less-than, so an equal-ranking later record never displaces an
    // earlier one. That is the whole of the dataset-order tiebreak described
    // in SOURCE_CONFLICT_POLICY: one record wins outright, and nothing is
    // combined with anything.
    if (bestRank === null || rank[0] < bestRank[0] || (rank[0] === bestRank[0] && rank[1] < bestRank[1])) {
      best = record;
      bestRank = rank;
    }
  }

  return best;
}

/**
 * Find the closest usable benchmark, or null.
 *
 * Tiers, first hit wins:
 *   1. `exact`            market + platform + industry + campaignType + metric
 *   2. `industry`         market + platform + industry + metric
 *   3. `campaign_type`    market + platform + campaignType + metric
 *   4. `platform_market`  market + platform + metric
 *   5. null
 *
 * Tiers 1 and 2 are skipped when the query has no industry; tiers 1 and 3 are
 * skipped when it has no campaign type. Skipping is not relaxing — we simply
 * cannot claim a precision we did not test.
 *
 * Works correctly on an EMPTY dataset: returns null, throws nothing.
 */
export function findBenchmark(
  records: BenchmarkRecord[],
  query: BenchmarkQuery,
): BenchmarkMatch | null {
  if (!Array.isArray(records) || records.length === 0) return null;

  // ── The boundary. Built once, never widened. ──────────────────────────
  const inScope = records.filter(
    (record) =>
      record.market === query.market &&
      record.platform === query.platform &&
      record.metric === query.metric &&
      isUsable(record),
  );
  if (inScope.length === 0) return null;

  const hasIndustry = typeof query.industry === 'string' && query.industry.trim().length > 0;
  const hasCampaignType = query.campaignType !== null && query.campaignType !== undefined;

  // 1. exact
  if (hasIndustry && hasCampaignType) {
    const hit = pickBest(
      inScope.filter(
        (r) => sameIndustry(r.industry, query.industry as string) && r.campaignType === query.campaignType,
      ),
      { preferNullCampaignType: false, preferCrossIndustry: false },
    );
    if (hit) return { record: hit, precision: 'exact' };
  }

  // 2. industry (campaign type relaxed)
  if (hasIndustry) {
    const hit = pickBest(
      inScope.filter((r) => sameIndustry(r.industry, query.industry as string)),
      { preferNullCampaignType: true, preferCrossIndustry: false },
    );
    if (hit) return { record: hit, precision: 'industry' };
  }

  // 3. campaign_type (industry relaxed)
  if (hasCampaignType) {
    const hit = pickBest(
      inScope.filter((r) => r.campaignType === query.campaignType),
      { preferNullCampaignType: false, preferCrossIndustry: true },
    );
    if (hit) return { record: hit, precision: 'campaign_type' };
  }

  // 4. platform_market (industry and campaign type relaxed)
  const fallback = pickBest(inScope, { preferNullCampaignType: true, preferCrossIndustry: true });
  if (fallback) return { record: fallback, precision: 'platform_market' };

  return null;
}

/**
 * Why a query found nothing — as specific as the dataset allows.
 * Used by `comparison.ts` to pick an honest `reason`, and by availability
 * reporting. Returns null when a match WAS possible.
 */
export function diagnoseMiss(
  records: BenchmarkRecord[],
  query: BenchmarkQuery,
): 'no_benchmark_for_market' | 'no_benchmark_for_industry' | 'no_benchmark_for_metric' | null {
  const usable = (records ?? []).filter(isUsable);

  const inMarket = usable.filter((r) => r.market === query.market);
  if (inMarket.length === 0) return 'no_benchmark_for_market';

  const inMarketPlatform = inMarket.filter((r) => r.platform === query.platform);
  // No data at all for this platform inside this market is still, from the
  // user's point of view, "nothing covering your market/platform pair".
  if (inMarketPlatform.length === 0) return 'no_benchmark_for_market';

  const inScope = inMarketPlatform.filter((r) => r.metric === query.metric);
  if (inScope.length === 0) {
    // We have data for this market+platform but not this metric. If we also
    // hold nothing at all for the requested vertical, say THAT instead — it is
    // the more useful fact for the user.
    const hasIndustry = typeof query.industry === 'string' && query.industry.trim().length > 0;
    if (hasIndustry && !inMarketPlatform.some((r) => sameIndustry(r.industry, query.industry as string))) {
      return 'no_benchmark_for_industry';
    }
    return 'no_benchmark_for_metric';
  }

  // inScope is non-empty, so the cascade always lands at least at
  // `platform_market`. There is no miss to diagnose.
  return null;
}
