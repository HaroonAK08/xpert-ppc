/**
 * Problem detection for campaign-level Google Ads / Meta Ads CSV exports.
 *
 * Four rules of the house:
 *
 * 1. **All arithmetic comes from `engines/metrics.ts`.** This file used to
 *    carry private copies of `sum`, `percent` and `statsFor` that were
 *    line-for-line duplicates of the ones in `analyze.ts`. They agreed until
 *    they didn't, and one report ended up stating two different account CTRs.
 *    There is now one calculation layer and this file calls it.
 *
 * 2. **"The rest of this account" means the rest of it.** Every `*_VS_ACCOUNT`
 *    rule compares a campaign against `summarizeExcluding(...)` — the account
 *    with that campaign taken out. Comparing a campaign against an average it
 *    is itself inside made the biggest spender nearly unflaggable, which is
 *    the one case where flagging matters most, and made the sentence false in
 *    every other case.
 *
 * 3. **Nothing is said that is wrong for the platform in front of us.** Google
 *    reports keywords, search terms, Quality Score and ad groups; Meta reports
 *    creative, placements, audiences and ad sets, and calls its conversions
 *    column Results. Every user-facing string here is either true on both
 *    platforms or has a per-platform variant in `PLATFORM_VOCABULARY`. The
 *    file was previously platform-blind and emitted Google vocabulary into
 *    Meta reports.
 *
 * 4. **Missing data is missing, not bad.** A column that is not in the export
 *    is reported as a tracking/data finding, never as poor performance. A
 *    blank cell is never read as a zero.
 *
 * Nothing here is an industry benchmark. Every "vs account" rule is an
 * internal comparison, which says nothing about whether the account as a whole
 * is good or bad.
 */

import type {
  AuditContext,
  Confidence,
  ConfidenceAssessment,
  Evidence,
  Finding,
  FindingCategory,
  FindingRole,
  MetricKey,
  Severity,
  SupportingSignal,
  ThresholdKind,
} from '../contracts/audit';
import { PLATFORMS, type CampaignType, type Platform } from '../config';
import {
  share,
  summarize,
  summarizeExcluding,
  type MetricSummary,
  type MetricTotals,
} from './metrics';
import type { CampaignRow, ParsedReport, ReportColumn } from './parse-report';

/* ---------------------------------------------------------------- *
 * Codes
 * ---------------------------------------------------------------- */

export const DETECTION_CODES = [
  'SPEND_NO_CONVERSIONS',
  'SPEND_CONCENTRATION',
  'LOW_CTR_VS_ACCOUNT',
  'HIGH_CPA_VS_ACCOUNT',
  'HIGH_CPC_VS_ACCOUNT',
  'LOW_CONVERSION_RATE_VS_ACCOUNT',
  'CLICKS_NO_IMPRESSIONS',
  'IMPRESSIONS_NO_CLICKS',
  'ZERO_IMPRESSIONS',
  'MISSING_CONVERSION_TRACKING',
  'MISSING_CONVERSION_VALUE',
  'DUPLICATE_CAMPAIGN_ROWS',
  'INVALID_NUMERIC_VALUES',
  'NEGATIVE_VALUES',
] as const;

export type DetectionCode = (typeof DETECTION_CODES)[number];

/**
 * `DETECTION_RULE_METRICS` and `DETECTION_RECOMMENDATION_CODES` used to be
 * written out here by hand, beside the rules they describe but with nothing
 * tying the two together. They are now DERIVED from `DETECTION_RULE_REGISTRY`
 * at the bottom of this file — same names, same shapes, same exports, but no
 * longer a second copy of the truth that somebody has to remember to update.
 */

/* ---------------------------------------------------------------- *
 * Platform vocabulary
 * ----------------------------------------------------------------
 * The mechanism that keeps Google words out of Meta reports. Two separate
 * objects, no shared pool of phrases to draw the wrong one from, and no rule
 * allowed to hardcode a platform noun inline.
 *
 * The column names matter as much as the advice: the parser maps Meta's
 * `Results` header onto the same `conversions` field as Google's
 * `Conversions`, so a Meta report that talks about "the conversions column"
 * is telling the reader to look for a column their export does not have —
 * and disagreeing with the recommendation printed beside it, which says
 * "results column".
 * ---------------------------------------------------------------- */

export type PlatformVocabulary = {
  /** Column names and nouns, as the platform's own export spells them. */
  conversionsColumn: string;
  conversionsLabel: string;
  conversionNoun: string;
  conversionsNoun: string;
  conversionValueColumn: string;
  costPerConversion: string;
  costPerConversionLabel: string;
  /** Meta Ads Manager has no "conversion rate" column; it reports a result rate. */
  conversionRateNoun: string;
  conversionRateLabel: string;
  clicksNoun: string;
  clicksLabel: string;
  costPerClick: string;
  ctrNoun: string;
  ctrAbbreviation: string;
  /** What a campaign-level export cannot see beneath the campaign name. */
  invisibleDimensions: string;
  /** What a repeated campaign name usually means the report was split by. */
  segmentExamples: string;
  /** Why a campaign might not have served. */
  nonServingReasons: string;
  /** Per-field label for data-quality findings, so column names stay the user's. */
  fieldLabels: Record<NumericField, string>;
  /** Whole limitation sentences that are only true on one platform. */
  ctrDriversLimitation: string;
  deliveryMixLimitation: string;
  lowClickSurfaceLimitation: string;
  servingSurfaceLimitation: string;
  cpcDriversLimitation: string;
  conversionDefinitionLimitation: string;
  /** Why the file cannot say whether concentrated spend was deliberate. */
  concentrationBlindSpotLimitation: string;
  /**
   * Why a CAUSE cannot be named, per finding category.
   *
   * These are the sentences behind `confidenceBasis.causalReason`, and they
   * live here for the same reason every other user-facing string does: "which
   * creative or placement served these impressions" is the honest answer on
   * Meta and a wrong one on Google. A single platform-blind table would have
   * put the other platform's nouns into every finding's reason, which is
   * exactly the defect rule 3 exists to prevent.
   */
  causalLimits: Record<FindingCategory, string>;
};

export const PLATFORM_VOCABULARY: Record<Platform, PlatformVocabulary> = {
  google_ads: {
    conversionsColumn: 'conversions column',
    conversionsLabel: 'Conversions',
    conversionNoun: 'conversion',
    conversionsNoun: 'conversions',
    conversionValueColumn: 'conversion value column',
    costPerConversion: 'cost per conversion',
    costPerConversionLabel: 'cost per conversion',
    conversionRateNoun: 'conversion rate',
    conversionRateLabel: 'conversion rate',
    clicksNoun: 'clicks',
    clicksLabel: 'Clicks',
    costPerClick: 'cost per click',
    ctrNoun: 'click-through rate',
    ctrAbbreviation: 'CTR',
    invisibleDimensions: 'keywords, search terms, ad creatives, ad groups, devices or time of day',
    segmentExamples: 'by day, device, network or ad group',
    nonServingReasons: 'paused, out of budget, limited by bid or targeting, or disapproved',
    fieldLabels: {
      impressions: 'impressions',
      clicks: 'clicks',
      cost: 'cost',
      conversions: 'conversions',
      conversionValue: 'conversion value',
    },
    ctrDriversLimitation:
      'Campaign-level CSV cannot show which keywords, ads or search terms drove this. Ad relevance and Quality Score are not visible in this export.',
    deliveryMixLimitation:
      'Campaign types are not comparable like for like: Display, Video and Performance Max click-through rates are structurally different from Search, and the export may not state the type.',
    lowClickSurfaceLimitation:
      'Display and Video campaigns routinely run at very low click-through rates, and the export may not state the campaign type.',
    servingSurfaceLimitation:
      'Campaign-level CSV cannot show which ads, keywords or search terms served these impressions.',
    cpcDriversLimitation:
      'Auction competition, keyword intent and campaign type all move cost per click and none of them are in this export.',
    conversionDefinitionLimitation:
      'What counts as a conversion is whatever this account is configured to count, and the export does not say which action that is.',
    concentrationBlindSpotLimitation:
      'The export does not show budgets, bid strategy or impression share, so it cannot say whether the concentration is deliberate or the result of one campaign absorbing shared budget.',
    causalLimits: {
      performance_efficiency:
        'A cost above the rest of the account does not identify what drove it: auction competition, keyword intent, funnel stage and campaign type all move it, and none of them are in a campaign-level export.',
      budget_allocation:
        'The export carries no budgets, bid strategy or impression share, so it cannot say whether the concentration was chosen or simply happened.',
      engagement_traffic:
        'A low click-through rate does not prove poor creative. Which ads, keywords or search terms served these impressions is not in this file.',
      conversion_performance:
        'A low conversion rate does not prove a weak landing page or offer, and zero conversions do not prove that tracking has stopped firing. The export shows neither the page nor the tracking setup.',
      data_quality:
        'The file shows that the figures disagree, not what the export did to produce them. A credit, a segmented pull and a corrupted download all look alike once written to CSV.',
      tracking_coverage:
        'The file shows what is not being recorded, not whether the gap is in the ad account or only in this export.',
    },
  },
  meta_ads: {
    conversionsColumn: 'results column',
    conversionsLabel: 'Results',
    conversionNoun: 'result',
    conversionsNoun: 'results',
    conversionValueColumn: 'purchase conversion value column',
    costPerConversion: 'cost per result',
    costPerConversionLabel: 'cost per result',
    conversionRateNoun: 'result rate',
    conversionRateLabel: 'result rate',
    clicksNoun: 'link clicks',
    clicksLabel: 'Link clicks',
    costPerClick: 'cost per link click',
    ctrNoun: 'link click-through rate',
    ctrAbbreviation: 'link CTR',
    invisibleDimensions: 'ad sets, creative, placements, audiences or time of day',
    segmentExamples: 'by day, placement, age bracket or ad set',
    nonServingReasons:
      'paused, out of budget, held in the learning phase, limited by audience size, or rejected in review',
    fieldLabels: {
      impressions: 'impressions',
      clicks: 'link clicks',
      cost: 'amount spent',
      conversions: 'results',
      conversionValue: 'purchase conversion value',
    },
    ctrDriversLimitation:
      'Campaign-level CSV cannot show which creative, placements or audiences drove this. Quality ranking and engagement rate ranking are not visible in this export.',
    deliveryMixLimitation:
      'Placements are not comparable like for like: Audience Network and Reels link click-through rates are structurally different from Feed, and the export does not state the placement mix.',
    lowClickSurfaceLimitation:
      'Audience Network and other low-intent placements routinely run at very low link click-through rates, and the export does not state the placement mix.',
    servingSurfaceLimitation:
      'Campaign-level CSV cannot show which creative, placements or audiences served these impressions.',
    cpcDriversLimitation:
      'Auction competition, audience size, placement mix and creative fatigue all move cost per link click and none of them are in this export.',
    conversionDefinitionLimitation:
      'The Results column counts whatever the campaign objective defines, so two campaigns on different objectives are not counting the same thing, and the export does not state the objective.',
    concentrationBlindSpotLimitation:
      'The export does not show budgets, bid strategy or delivery caps, so it cannot say whether the concentration is deliberate or the result of one campaign absorbing shared budget.',
    causalLimits: {
      performance_efficiency:
        'A cost above the rest of the account does not identify what drove it: auction competition, audience size, placement mix and creative fatigue all move it, and none of them are in a campaign-level export.',
      budget_allocation:
        'The export carries no budgets, bid strategy or delivery caps, so it cannot say whether the concentration was chosen or simply happened.',
      engagement_traffic:
        'A low link click-through rate does not prove poor creative. Which ads, audiences or placements served these impressions is not in this file.',
      conversion_performance:
        'A low result rate does not prove a weak landing page or offer, and zero results do not prove that tracking has stopped firing. The export shows neither the page nor the tracking setup.',
      data_quality:
        'The file shows that the figures disagree, not what the export did to produce them. A credit, a segmented pull and a corrupted download all look alike once written to CSV.',
      tracking_coverage:
        'The file shows what is not being recorded, not whether the gap is in the ad account or only in this export.',
    },
  },
};

/* ---------------------------------------------------------------- *
 * Thresholds — tunable without touching rule logic
 * ---------------------------------------------------------------- */

export type NumericField = 'impressions' | 'clicks' | 'cost' | 'conversions' | 'conversionValue';

export type DetectionThresholds = {
  /** Share of account spend at or above which one campaign counts as concentrated. */
  spendConcentrationShare: number;
  /**
   * A campaign must have spent at least this many of the rest of the account's
   * cost per conversion before "no conversions" says anything. Expressed in
   * conversions rather than money so it works in any currency.
   */
  spendNoConversionsMinExpectedConversions: number;
  /** At or above this many expected conversions, zero conversions is a high finding. */
  spendNoConversionsHighSeverityExpectedConversions: number;
  /** Used only when the rest of the account has no cost per conversion to reference. */
  spendNoConversionsMinAccountSpendShare: number;
  /** Campaign CTR below this multiple of the rest of the account's CTR is flagged. */
  lowCtrMultiplier: number;
  /** Too few impressions and CTR is noise, not a signal. */
  lowCtrMinImpressions: number;
  highCpaMultiplier: number;
  /** Below this many conversions in the rest of the account, CPA is not stable enough to compare. */
  highCpaMinAccountConversions: number;
  /** Below this many clicks, a campaign's own CPA is one or two lucky conversions. */
  highCpaMinCampaignClicks: number;
  highCpcMultiplier: number;
  highCpcMinClicks: number;
  lowConversionRateMultiplier: number;
  lowConversionRateMinClicks: number;
  impressionsNoClicksMinImpressions: number;
  /**
   * How improbable zero clicks has to be, against the rest of the account's own
   * click rate, before the finding says so out loud.
   */
  impressionsNoClicksUnlikelihood: number;
  /** Fields checked for negative values. */
  negativeValueFields: NumericField[];
  /** How many individual negative cells are listed before the list is cut. */
  negativeValueEvidenceLimit: number;
  /** Fields checked for "column present but value unparseable". */
  validatedNumericFields: NumericField[];
};

export const DETECTION_THRESHOLDS: DetectionThresholds = {
  spendConcentrationShare: 0.5,
  spendNoConversionsMinExpectedConversions: 1,
  spendNoConversionsHighSeverityExpectedConversions: 3,
  spendNoConversionsMinAccountSpendShare: 0.01,
  lowCtrMultiplier: 0.5,
  lowCtrMinImpressions: 100,
  highCpaMultiplier: 2,
  highCpaMinAccountConversions: 3,
  highCpaMinCampaignClicks: 50,
  highCpcMultiplier: 2,
  highCpcMinClicks: 50,
  lowConversionRateMultiplier: 0.5,
  lowConversionRateMinClicks: 50,
  impressionsNoClicksMinImpressions: 1000,
  impressionsNoClicksUnlikelihood: 0.001,
  negativeValueFields: ['impressions', 'clicks', 'cost'],
  negativeValueEvidenceLimit: 10,
  validatedNumericFields: ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue'],
};

/**
 * Per-platform threshold differences.
 *
 * Only the two impression floors differ, and only because they are noise
 * floors rather than judgements. The same budget buys roughly an order of
 * magnitude more impressions on a CPM-priced feed than in a query-triggered
 * search auction, so 100 or 1,000 impressions — a meaningful sample on Google
 * — is a few minutes of delivery on Meta and filters nothing. Raising them
 * keeps the floors at a comparable level of evidence rather than a comparable
 * number.
 *
 * Every multiplier is deliberately SHARED. A multiplier compares a campaign
 * against its own account, so it carries no platform assumption, and inventing
 * different ones per platform would be fabricating a difference we have not
 * measured.
 */
export const PLATFORM_THRESHOLD_OVERRIDES: Record<Platform, Partial<DetectionThresholds>> = {
  google_ads: {},
  meta_ads: {
    lowCtrMinImpressions: 1000,
    impressionsNoClicksMinImpressions: 5000,
  },
};

/* ---------------------------------------------------------------- *
 * Stats — weighted, from the shared calculation layer
 * ---------------------------------------------------------------- */

/** A `MetricSummary` with the campaign's name attached. */
export type CampaignStats = MetricSummary & {
  name: string;
  /** How many CSV rows carried this name. More than one means a segmented export. */
  rowCount: number;
};

/**
 * Weighted stats for a set of rows.
 *
 * Totals first, rates derived from totals — `summarize` is the only place that
 * arithmetic happens now.
 */
export function statsFor(name: string, rows: readonly MetricTotals[]): CampaignStats {
  return { name, rowCount: rows.length, ...summarize(rows) };
}

export function groupByCampaign(rows: CampaignRow[]): Map<string, CampaignRow[]> {
  const groups = new Map<string, CampaignRow[]>();
  for (const row of rows) {
    const existing = groups.get(row.name) ?? [];
    existing.push(row);
    groups.set(row.name, existing);
  }
  return groups;
}

export function campaignStats(report: ParsedReport): CampaignStats[] {
  return [...groupByCampaign(report.rows).entries()].map(([name, rows]) => statsFor(name, rows));
}

/**
 * Weighted figures for the WHOLE account, this campaign included.
 *
 * Correct for anything that describes the account — totals, the spend base a
 * share is taken of, the context line in a tracking finding. It is NOT the
 * basis for a "compared with the rest of this account" claim; use
 * `DetectionInput.restOfAccount` for that.
 */
export function accountStats(report: ParsedReport): CampaignStats {
  return statsFor('All campaigns', report.rows);
}

/* ---------------------------------------------------------------- *
 * Formatting
 * ---------------------------------------------------------------- */

function fmtPct(value: number): string {
  return `${value.toFixed(2)}%`;
}

function fmtInt(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

function fmtMoney(value: number, currency: string | null): string {
  const amount = value.toFixed(2);
  return currency ? `${currency} ${amount}` : amount;
}

function fmtNum(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/**
 * A figure in a confidence sentence, at a precision that suits its size.
 *
 * A sample can be 60,000 impressions or 0.03 of account spend, and one fixed
 * number of decimal places is wrong for one of them: `22.000000000000004x` is
 * noise and `0.0` is a lie.
 */
function fmtQuantity(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value)) return fmtInt(value);
  const magnitude = Math.abs(value);
  return magnitude >= 10 ? value.toFixed(0) : magnitude >= 1 ? value.toFixed(1) : value.toFixed(3);
}

function fmtMoneyOrAbsent(value: number | null, currency: string | null): string {
  return value === null ? 'not in export' : fmtMoney(value, currency);
}

function fmtIntOrAbsent(value: number | null): string {
  return value === null ? 'not in export' : fmtInt(value);
}

/** "the other 3 campaigns" / "the one other campaign". */
function otherCampaignsLabel(count: number): string {
  return count === 1 ? 'the one other campaign' : `the other ${count} campaigns`;
}

/** 0.001 -> "1 in 1,000". Used so a probability is printed as odds, not as "0.1%". */
function oneIn(probability: number): string {
  return `1 in ${fmtInt(Math.round(1 / probability))}`;
}

/* ---------------------------------------------------------------- *
 * Rule plumbing
 * ---------------------------------------------------------------- */

/**
 * PUBLIC API CHANGE: `platform` is now REQUIRED.
 *
 * It used to be accepted and silently ignored, which is how Google-only
 * wording ended up in Meta reports. Making it required means a caller that
 * forgets it fails to compile instead of producing a plausible, wrong report.
 */
export type DetectionContext = Partial<AuditContext> & {
  platform: Platform;
  /** Override any threshold without editing rule logic. */
  thresholds?: Partial<DetectionThresholds>;
};

export type DetectionInput = {
  report: ParsedReport;
  /** One entry per campaign name, with duplicate rows summed. */
  campaigns: CampaignStats[];
  /** Weighted totals and rates for the whole account, every campaign included. */
  account: CampaignStats;
  /**
   * The account with one campaign removed — the honest basis for any claim
   * phrased "compared with the rest of this account". Null when there is no
   * rest, i.e. a single-campaign account, in which case there is nothing to
   * compare against and the rule must stay silent.
   */
  restOfAccount: (campaignName: string) => CampaignStats | null;
  thresholds: DetectionThresholds;
  platform: Platform;
  vocabulary: PlatformVocabulary;
  currency: string | null;
  hasColumn: (column: ReportColumn) => boolean;
};

/* ---------------------------------------------------------------- *
 * The rule registry
 * ----------------------------------------------------------------
 * One entry per rule, carrying everything that is true ABOUT a rule next to
 * the code that runs it.
 *
 * This metadata used to be scattered across four places that had to be kept
 * in step by hand — `DETECTION_RULE_METRICS`, `DETECTION_RECOMMENDATION_CODES`,
 * the severity on the rule object and the numbers in `DETECTION_THRESHOLDS` —
 * and nothing checked that they were. A new rule could ship pointing at a
 * recommendation that did not exist, or naming a metric the report layer could
 * not line up with a benchmark, and the first sign of it would be a user
 * reading a finding with no advice attached. Both published maps are now
 * DERIVED from this registry at the bottom of the file, so that particular
 * drift is not something to catch; it is something that cannot be written
 * down.
 *
 * The field that earns the registry its keep is `thresholds[].kind`. A number
 * that follows from arithmetic, a number taken from a published study and a
 * number we picked because it felt about right are three different claims
 * about the world, and a report that cannot tell them apart will make all
 * three in the same voice. Most of the numbers in this file are the third
 * kind. They are labelled as such, and `DETECTION_THRESHOLD_KIND_COUNTS`
 * publishes the tally, so how much of this engine is judgement is a figure
 * anyone can read rather than a thing they have to take on trust.
 * ---------------------------------------------------------------- */

/**
 * A number a rule tests against, and — the point of recording it — what KIND
 * of number it is.
 */
export type RuleThreshold = {
  /**
   * The key in `DETECTION_THRESHOLDS` the number is read from, so it stays
   * tunable without editing rule logic. `null` when the rule tests a
   * structural fact rather than a figure: "a click needs an impression" has no
   * dial to turn.
   */
  key: keyof DetectionThresholds | null;
  kind: ThresholdKind;
  /** What the number means, in the rule's own terms, and where it came from. */
  describes: string;
};

/**
 * A sample floor a rule refuses to speak below.
 *
 * Kept apart from `thresholds` because these decide something different. A
 * threshold decides whether a figure is bad; a minimum decides whether the
 * file carries enough evidence to have an opinion at all. Conflating the two
 * is how a rule ends up filing a high-severity finding about $1.20 of spend.
 */
export type RuleMinimumData = {
  /** What is being counted. */
  quantity: string;
  /** Whose count it is. */
  of: 'campaign' | 'rest_of_account' | 'account' | 'report';
  /** Where the floor is configured, or `null` when it is structural. */
  key: keyof DetectionThresholds | null;
  why: string;
};

export type DetectionRule = {
  /**
   * Stable, versioned identity — `DET-<SLUG>@<version>`.
   *
   * Deliberately NOT the same thing as `code`. `code` is the display identity
   * that recommendations, the frontend and every report already stored on disk
   * reference, so it must never move. `ruleId` carries the version, so a
   * report can record which revision of a rule produced a finding without
   * renaming anything a user-facing layer depends on.
   */
  ruleId: string;
  code: DetectionCode;
  /** Short human name. The `title` of a finding is about one campaign; this is about the rule. */
  name: string;
  /** What the rule looks for, and what it deliberately does not claim. */
  description: string;
  category: FindingCategory;
  /**
   * Which platforms the rule applies to.
   *
   * All fourteen apply to both, and that is written out rather than left as an
   * implicit truth. A rule that is one day Google-only should be visibly
   * Google-only here, not quietly returning nothing inside `evaluate` for
   * reasons a reader has to reverse-engineer.
   */
  platforms: readonly Platform[];
  /** `null` means "any campaign type". No rule is type-specific today. */
  campaignTypes: readonly CampaignType[] | null;
  /**
   * `null` means "any industry". No rule is industry-specific today, and that
   * is stated rather than inferred — an empty array would read as "applies to
   * no industry", which is the opposite.
   */
  industries: readonly string[] | null;
  /** Derived metrics the rule reads. Empty for the data-quality rules. */
  requiredMetrics: readonly MetricKey[];
  /**
   * Columns the export must carry for the rule to have anything to say.
   *
   * DECLARATIVE. The guard that actually stops a rule running is the
   * `hasColumn` check inside `evaluate`, because some rules fire ON the
   * absence of a column and could not be driven from this list. It is here so
   * a caller can explain a silent rule without reading its body.
   */
  requiredColumns: readonly ReportColumn[];
  minimumData: readonly RuleMinimumData[];
  /**
   * Every number the rule tests against. The FIRST entry is the one that
   * decides whether a finding fires, and is what lands in
   * `Finding.thresholdKind` unless a finding names a different one.
   */
  thresholds: readonly RuleThreshold[];
  /** The severity the rule files at unless a finding downgrades itself. */
  severity: Severity;
  /**
   * How this rule's findings decide their confidence, in prose so it can be
   * read and argued with. `confidenceFor` is the implementation; this is the
   * claim it is implementing.
   */
  confidenceRule: string;
  /** Whether the finding is about one or more campaigns, or about the file. */
  scope: 'campaign' | 'account';
  /**
   * Which metric from the shared contract vocabulary the rule is about, so the
   * report layer can line findings up with benchmark comparisons. `null` means
   * the rule is about data quality, not a metric.
   */
  metric: MetricKey | null;
  /**
   * The `REC_*` code in `recommendations.ts` this rule's findings point at.
   * Singular: every rule has exactly one, and a one-element array that only
   * ever holds one element is a shape inviting a second source of truth.
   */
  recommendationCode: string;
  /**
   * Bumped when THIS rule's logic, thresholds or severity change. Must match
   * the `@n` suffix of `ruleId`; the tests assert it.
   */
  version: number;
  evaluate: (input: DetectionInput) => Finding[];
};

/** Every platform, written out as data so `platforms` is never an assumption. */
const EVERY_PLATFORM: readonly Platform[] = PLATFORMS;

/* ---------------------------------------------------------------- *
 * Confidence — three questions, asked separately
 * ----------------------------------------------------------------
 * This section used to answer three questions with one number, and a real
 * report showed what that costs. Seven findings, every one of them exact
 * arithmetic on complete data — "Search - Food Delivery converts 0.82% of its
 * clicks (9/1,100) against 5.52% for the rest of the account (179/3,240)" —
 * and the summary line read "0 of 7 findings rest on high-confidence
 * evidence". Nine over eleven hundred is not an uncertain division. What was
 * uncertain was the 0.5x cutoff that called it a problem, and WHY the campaign
 * converts badly. The old single level discounted the arithmetic for the sins
 * of the cutoff, so the report told the reader we doubted our own sums.
 *
 * Three questions, three answers:
 *
 *   EVIDENCE — how directly the data supports the OBSERVATION. Decided by what
 *     kind of figure it is, whether the fields behind it could be read, and
 *     how much of it there is against the rule's own floor. A contradiction
 *     visible in the file and an exact ratio on a healthy sample are both
 *     `high`. A MISSING BENCHMARK DOES NOT ENTER INTO IT: having nothing to
 *     compare against limits what can be concluded, it is never a reason to
 *     doubt a division.
 *
 *   BENCHMARK — how trustworthy and relevant the thing it was measured against
 *     is. `not_applicable` wherever a rule compared a campaign with the rest of
 *     its own account, or compared nothing at all. That is NOT a weak
 *     benchmark, and the two must stay distinguishable: "we used none" and
 *     "the one we used is shaky" are different sentences, and only the second
 *     is a reason to trust the finding less.
 *
 *   CAUSAL — how certain the EXPLANATION is. Low almost everywhere, and that
 *     is the honest answer rather than a hedge: a low click-through rate does
 *     not prove poor creative, a low conversion rate does not prove a bad
 *     landing page, and zero conversions do not prove broken tracking. The
 *     exception is a finding whose mechanism IS its observation — a click
 *     without an impression, a column that is not in the file — where there is
 *     no inference between the figure and its cause to be wrong about.
 *
 * Every answer carries a sentence. A classification with no reason attached is
 * a guess wearing a label, and a reader cannot argue with it.
 *
 * `thresholdKind` has not moved and has not changed meaning. What it no longer
 * does is set the evidence level, because what kind of number the CUTOFF is
 * says nothing about whether the MEASUREMENT is right. It decides how far the
 * threshold itself can be trusted — `confidenceFor`, unchanged below — and
 * whether a cause may be claimed at all.
 * ---------------------------------------------------------------- */

/** Evidence at this multiple of the rule's floor is worth more than the minimum claim. */
export const CONFIDENCE_SOLID_SAMPLE_MULTIPLE = 3;
/** And at this multiple, as much as a sample can carry. Both are our numbers, not anyone's finding. */
export const CONFIDENCE_STRONG_SAMPLE_MULTIPLE = 10;

export type ConfidenceSample = {
  /** The quantity the rule's floor is on, as observed. */
  observed: number;
  /** That floor. */
  floor: number;
  /**
   * What is being counted, for the reason sentence. Defaults to the rule's
   * first `minimumData` entry, which is the floor for every rule but one.
   */
  quantity?: string;
};

/** Whether the finding measured against anything, and whether that thing was ours. */
export type ComparisonMode = 'none' | 'internal' | 'benchmark';

/**
 * How the figure a finding quotes was arrived at.
 *
 * `observed` — read straight off the file: a count, a recorded zero, a column
 *   that is not there.
 * `arithmetic` — an exact ratio of observed totals. Certain in the same way as
 *   an `observed` figure once there is enough of it; 9/1,100 is not an
 *   estimate.
 * `inferred` — projected from something else rather than measured.
 *
 * No rule in this file quotes an `inferred` figure as its own observation
 * today. Several COMPARE against an inferred number — the conversions the rest
 * of the account's cost per conversion says a spend should have bought — but
 * that is the other side of the comparison and is graded as such. The
 * distinction is kept here because the day a rule does quote a projection, the
 * difference between measuring and modelling should already have a name.
 */
export const EVIDENCE_DERIVATIONS = ['observed', 'arithmetic', 'inferred'] as const;
export type EvidenceDerivation = (typeof EVIDENCE_DERIVATIONS)[number];

export type ConfidenceBasis = {
  thresholdKind: ThresholdKind;
  comparison: ComparisonMode;
  /** `null` when the rule has no sample floor, which is the weakest case. */
  sample: ConfidenceSample | null;
};

/** Everything the three-dimension assessment needs that `confidenceFor` does not. */
export type ConfidenceAssessmentBasis = ConfidenceBasis & {
  /** Decides which "we cannot say why" sentence is the true one. */
  category: FindingCategory;
  /**
   * The platform's sentences for that question. Passed in rather than looked
   * up, so this function cannot print Google nouns into a Meta report by
   * reaching for a table that knows nothing about either.
   */
  causalLimits: Record<FindingCategory, string>;
  /** Defaults to `arithmetic`: most rules quote an exact ratio of two totals. */
  derivation?: EvidenceDerivation;
  /**
   * The raw figures the OBSERVATION itself rests on. A `null` among them is a
   * field the export did not carry or could not parse, which is the one thing
   * that can leave an observation unsupported by its own data. Defaults to
   * nothing to check.
   */
  observedFrom?: readonly (number | null)[];
  /**
   * What it was measured against. Lets a benchmark that was SOUGHT and not
   * found stay distinguishable from one that was never needed.
   */
  comparisonValue?: number | null;
  /**
   * True when what the finding reports IS an absence — a column that is not in
   * the export. Mechanism and observation are then the same thing, which is
   * the only case besides a hard constraint where a cause can be stated
   * outright.
   */
  absenceIsTheObservation?: boolean;
};

const CONFIDENCE_RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };

function lowerOf(a: Confidence, b: Confidence): Confidence {
  return CONFIDENCE_RANK[a] <= CONFIDENCE_RANK[b] ? a : b;
}

/**
 * How much evidence is behind the measurement, as a multiple of the rule's own
 * floor. A campaign sitting exactly on the floor is the weakest version of its
 * finding; one at ten times the floor is the strongest the file can offer.
 */
function sampleStrength(sample: ConfidenceSample | null): Confidence {
  if (sample === null || sample.floor <= 0) return 'low';
  if (sample.observed >= sample.floor * CONFIDENCE_STRONG_SAMPLE_MULTIPLE) return 'high';
  if (sample.observed >= sample.floor * CONFIDENCE_SOLID_SAMPLE_MULTIPLE) return 'medium';
  return 'low';
}

/**
 * How far the CUTOFF that called this a problem can be trusted.
 *
 * Unchanged, including its name and its answers — what has changed is the
 * question it is understood to be answering. It used to be read as the
 * confidence of the whole finding, which is how an exact division ended up
 * graded `medium` because the ratio it was tested against is a number we
 * chose. It is now one input among three, and the one it is right for.
 *
 *   1. WHAT KIND OF NUMBER decided it. A hard constraint and a definition are
 *      not estimates — nothing about the sample can make them less true.
 *   2. HOW MUCH EVIDENCE is behind the measurement, against the rule's floor.
 *   3. WHAT IT WAS COMPARED AGAINST. An account compared only with itself
 *      cannot vouch for itself, so an internally-derived statistic is capped at
 *      `medium` however large the sample.
 *
 * The hard rule, and the one the spec calls out: an `internal_heuristic` NEVER
 * reaches `high`. The number was chosen by us. A large sample makes a guess
 * well-measured, not correct.
 */
export function confidenceFor({ thresholdKind, comparison, sample }: ConfidenceBasis): Confidence {
  // Observed facts and definitions. Nothing is being estimated, so there is
  // nothing for a sample size to weaken.
  if (thresholdKind === 'hard_constraint' || thresholdKind === 'mathematical') return 'high';

  const strength = sampleStrength(sample);

  const ceiling: Confidence =
    thresholdKind === 'internal_heuristic'
      ? // A number we chose. More data measures the guess more precisely; it
        // does not make the guess right.
        'medium'
      : thresholdKind === 'statistical'
        ? // Derived from a distribution. Which distribution decides the cap:
          // this account's own cannot corroborate a claim about this account.
          comparison === 'benchmark'
          ? 'high'
          : 'medium'
        : // published_benchmark: a cited external source can carry a high claim
          // if the sample is there to support it.
          'high';

  return lowerOf(strength, ceiling);
}

/** A level and the one sentence that justifies it. Neither travels alone. */
type Graded<Level> = { level: Level; reason: string };

/**
 * Why a cause cannot be named, per platform and per category.
 *
 * DERIVED from `PLATFORM_VOCABULARY`, where the sentences live, rather than
 * written out a second time here. A table and not one sentence, because "we
 * cannot say why" is useless to a reader who wants to know what WOULD let us:
 * each entry names the specific thing a campaign-level export does not carry.
 */
export const CAUSAL_LIMITS: Record<Platform, Record<FindingCategory, string>> = Object.fromEntries(
  PLATFORMS.map((platform) => [platform, PLATFORM_VOCABULARY[platform].causalLimits]),
) as Record<Platform, Record<FindingCategory, string>>;

function assessEvidence(
  basis: ConfidenceAssessmentBasis,
): Graded<Confidence | 'insufficient_data'> {
  const { thresholdKind, sample, derivation = 'arithmetic', observedFrom = [] } = basis;

  if (thresholdKind === 'hard_constraint') {
    return {
      level: 'high',
      reason:
        'Two figures in the export contradict each other, which is visible in the file itself. No sample size makes a contradiction less true.',
    };
  }
  if (thresholdKind === 'mathematical') {
    return {
      level: 'high',
      reason:
        'The observation follows from what the columns mean rather than from an estimate: the file either carries the figure or it does not.',
    };
  }

  // The only thing that can leave an observation unsupported by its own data.
  // A threshold we chose cannot do it, and neither can an absent benchmark.
  const unreadable = observedFrom.filter((value) => value === null).length;
  if (unreadable > 0) {
    return {
      level: 'insufficient_data',
      reason: `${unreadable} of the ${observedFrom.length} figures this observation rests on could not be read from the export, so the observation is not supported by the file it came from.`,
    };
  }

  const measured =
    derivation === 'observed'
      ? 'The figure is read straight off the export'
      : derivation === 'arithmetic'
        ? "The figure is an exact calculation on the export's own totals"
        : 'The figure is projected from another number rather than measured';

  if (sample === null || sample.floor <= 0) {
    return {
      level: 'low',
      reason: `${measured}, but the rule sets no floor on how much data has to be behind it, so this is the weakest version of its claim.`,
    };
  }

  const quantity = sample.quantity ?? 'observations';
  const multiple = sample.observed / sample.floor;
  const volume = `${fmtQuantity(sample.observed)} ${quantity} against the rule's floor of ${fmtQuantity(sample.floor)} (${fmtQuantity(multiple)}x)`;
  const strength = sampleStrength(sample);

  const band =
    strength === 'high'
      ? `at or past ${CONFIDENCE_STRONG_SAMPLE_MULTIPLE}x the floor, which is as much evidence as a campaign-level export can carry.`
      : strength === 'medium'
        ? `past ${CONFIDENCE_SOLID_SAMPLE_MULTIPLE}x the floor but short of the ${CONFIDENCE_STRONG_SAMPLE_MULTIPLE}x that would make it the strongest claim this file can make.`
        : 'at or near the floor itself, where one row either way moves the figure.';

  // A projection cannot reach the top band however much of it there is: more
  // data measures the model more precisely, it does not make the model right.
  if (derivation === 'inferred') {
    return {
      level: lowerOf(strength, 'medium'),
      reason: `${measured}, over ${volume} — ${band} A projected figure is held below the top band whatever the sample.`,
    };
  }

  return { level: strength, reason: `${measured}, over ${volume} — ${band}` };
}

function assessBenchmark(
  basis: ConfidenceAssessmentBasis,
): Graded<Confidence | 'insufficient_data' | 'not_applicable'> {
  const { comparison, thresholdKind, sample, comparisonValue = null } = basis;

  if (comparison === 'none') {
    return {
      level: 'not_applicable',
      reason:
        'Nothing was compared. The finding reports a single figure from this file, so there is no benchmark whose quality could be in question.',
    };
  }
  if (comparison === 'internal') {
    return {
      level: 'not_applicable',
      reason:
        'The comparison was against the rest of this account — a reference the file already contains, not a benchmark. No external figure was used, so there is no benchmark to be weak. It does mean the finding says nothing about how this account compares with other advertisers.',
    };
  }
  if (comparisonValue === null) {
    return {
      level: 'insufficient_data',
      reason:
        'A benchmark was needed for this comparison and none could be substantiated for this market, platform and industry, so the finding stands on its own figure alone.',
    };
  }

  const level = confidenceFor({ thresholdKind, comparison, sample });
  return {
    level,
    reason:
      thresholdKind === 'published_benchmark'
        ? `The comparison is against a cited external source, and the sample behind the measurement supports a ${level} claim on it.`
        : `An external figure, but the cutoff that turns a difference from it into a finding is one we chose, which holds this at ${level}.`,
  };
}

function assessCausal(basis: ConfidenceAssessmentBasis): Graded<Confidence | 'insufficient_data'> {
  const { thresholdKind, category, causalLimits, absenceIsTheObservation = false } = basis;

  if (thresholdKind === 'hard_constraint') {
    return {
      level: 'high',
      reason:
        'The mechanism IS the observation: two columns in the export cannot both be right, and nothing is inferred between the figure and its cause.',
    };
  }
  if (absenceIsTheObservation) {
    return {
      level: 'high',
      reason:
        'Nothing is inferred. The absent column is both what was observed and the reason the metric cannot be computed; why the column is absent is a separate question, and the finding leaves it in `limitations` rather than answering it here.',
    };
  }

  // Everything else. The observation can be exact and the explanation still be
  // a guess, and saying so is the point of keeping this dimension apart.
  return { level: 'low', reason: causalLimits[category] };
}

/**
 * The three dimensions, computed from what the rule already knows.
 *
 * A function, so it can be tested on its own and so no rule can hand-pick its
 * own grade. Each dimension is decided independently — that independence IS
 * the fix, and the test that proves it is the one that holds evidence at
 * `high` while `benchmark` reads `not_applicable`.
 */
export function assessConfidence(basis: ConfidenceAssessmentBasis): ConfidenceAssessment {
  const evidence = assessEvidence(basis);
  const benchmark = assessBenchmark(basis);
  const causal = assessCausal(basis);
  return {
    evidence: evidence.level,
    benchmark: benchmark.level,
    causal: causal.level,
    evidenceReason: evidence.reason,
    benchmarkReason: benchmark.reason,
    causalReason: causal.reason,
  };
}

function finding(
  rule: DetectionRule,
  parts: {
    title: string;
    explanation: string;
    affectedCampaigns: string[];
    evidence: Evidence[];
    limitations: string[];
    /**
     * Lets one finding file below its rule's declared severity when the file
     * does not carry the evidence to support the stronger claim.
     */
    severity?: Severity;
    /**
     * Overrides the rule's deciding threshold kind. Used only where ONE rule
     * can fire on two different kinds of evidence — see IMPRESSIONS_NO_CLICKS,
     * which is a heuristic impression floor until the account's own click rate
     * makes the zero improbable, and a statistic after that.
     */
    thresholdKind?: ThresholdKind;
    /**
     * The raw number the rule measured. Not a formatted string: `evidence`
     * keeps the display copy, and these are for the deduplication stage and
     * for anything that has to compare two findings arithmetically.
     * `null` when nothing numeric was measured, e.g. a column that is absent.
     */
    observedValue: number | null;
    /** The raw number it was measured against. `null` when nothing was. */
    comparisonValue: number | null;
    /** What `comparisonValue` IS. `null` when nothing was compared. */
    comparisonBasis: string | null;
    /** Evidence volume against this rule's floor. `null` when it has none. */
    sample: ConfidenceSample | null;
    /**
     * Defaults from `comparisonBasis`, because of the standing promise at the
     * top of this file: nothing here is an industry benchmark, so a comparison
     * that happened at all happened against this account.
     */
    comparison?: ComparisonMode;
    /**
     * How the quoted figure was arrived at. Defaults to `arithmetic` because
     * most rules here divide one observed total by another.
     */
    derivation?: EvidenceDerivation;
    /**
     * The raw figures the observation rests on, when it rests on more than
     * `observedValue`. A `null` among them means a column the export did not
     * carry, and an observation with an unreadable field under it is not an
     * observation.
     */
    observedFrom?: readonly (number | null)[];
    /** Set by the two rules whose whole subject is a column that is not there. */
    absenceIsTheObservation?: boolean;
    /**
     * REQUIRED, for the same reason `platform` is required on
     * `DetectionContext`: a confidence reason is user-facing copy, and copy
     * with no platform behind it is copy that will one day be wrong for the
     * report it is printed in.
     */
    vocabulary: PlatformVocabulary;
  },
): Finding {
  const thresholdKind = parts.thresholdKind ?? rule.thresholds[0]!.kind;
  const comparison: ComparisonMode =
    parts.comparison ?? (parts.comparisonBasis === null ? 'none' : 'internal');
  /**
   * The sample's name comes from the rule's own `minimumData` unless the
   * finding overrides it. One floor, declared once, described once: a reason
   * sentence that invented its own wording could disagree with the rule it is
   * explaining.
   */
  const sample: ConfidenceSample | null =
    parts.sample === null
      ? null
      : { quantity: rule.minimumData[0]?.quantity, ...parts.sample };
  const confidenceBasis = assessConfidence({
    thresholdKind,
    comparison,
    sample,
    category: rule.category,
    causalLimits: parts.vocabulary.causalLimits,
    derivation: parts.derivation,
    observedFrom: parts.observedFrom ?? [parts.observedValue],
    comparisonValue: parts.comparisonValue,
    absenceIsTheObservation: parts.absenceIsTheObservation,
  });
  return {
    code: rule.code,
    title: parts.title,
    severity: parts.severity ?? rule.severity,
    explanation: parts.explanation,
    affectedCampaigns: parts.affectedCampaigns,
    evidence: parts.evidence,
    relatedRecommendations: [rule.recommendationCode],
    limitations: parts.limitations,
    ruleId: rule.ruleId,
    category: rule.category,
    /**
     * EVIDENCE STRENGTH, and nothing else.
     *
     * The field keeps its name because consumers read it, but its meaning is
     * now precise: it is `confidenceBasis.evidence` — how well the data
     * supports the OBSERVATION — rather than one number standing in for the
     * observation, the threshold and the cause at once. That conflation is
     * what put "0 of 7 findings rest on high-confidence evidence" at the top
     * of a report whose every finding was an exact division on complete data.
     * The other two dimensions are beside it in `confidenceBasis`, and a
     * consumer that wants to talk about the benchmark or the cause should read
     * them rather than this.
     *
     * `insufficient_data` has no home in the three-level `Confidence` the
     * contract declares here, so it lands as `low` and the real answer stays
     * legible in `confidenceBasis.evidence`.
     */
    confidence:
      confidenceBasis.evidence === 'insufficient_data' ? 'low' : confidenceBasis.evidence,
    confidenceBasis,
    metric: rule.metric,
    observedValue: parts.observedValue,
    comparisonValue: parts.comparisonValue,
    comparisonBasis: parts.comparisonBasis,
    thresholdKind,
  };
}

function csvScopeLimitation(vocabulary: PlatformVocabulary): string {
  return `A campaign-level export cannot show ${vocabulary.invisibleDimensions}, so the cause cannot be identified from this file alone.`;
}

/**
 * The machine-readable twin of `INTERNAL_COMPARISON_EVIDENCE`. Every rule that
 * measures a campaign against `summarizeExcluding(...)` names the same basis,
 * so the deduplication stage can see that two findings compared like with like
 * without parsing a sentence.
 */
const REST_OF_ACCOUNT_BASIS = 'rest of account (weighted)';

const INTERNAL_COMPARISON_EVIDENCE: Evidence = {
  label: 'Comparison basis',
  value: 'internal account comparison, not an industry benchmark',
};

const NOT_A_BENCHMARK =
  'This is an internal account comparison, not an industry benchmark.';

const UNIFORMLY_WEAK_LIMITATION =
  'This is a comparison against this account only. If every campaign in the account performs poorly, no campaign will be flagged — internal comparison cannot detect an account that is uniformly weak.';

/* ---------------------------------------------------------------- *
 * Evidence-based performance guard
 * ----------------------------------------------------------------
 * Two rules — concentrated spend and an expensive click — are about cost, and
 * the product spec forbids calling either one bad on its own: "Do not flag a
 * campaign simply because its CPC is higher if the campaign is producing
 * sufficiently valuable conversions", and "Do not automatically classify
 * concentrated spend as bad performance."
 *
 * So both ask the same question before they speak: does the file show this
 * campaign returning at least as much as the rest of the account? Return on ad
 * spend answers it when conversion values are exported; cost per conversion
 * answers it when they are not. When neither is available the answer is
 * `unknown`, and `unknown` is NOT "fine" — absence of conversion data cannot
 * establish that a campaign is paying its way. What each rule does with
 * `unknown` is its own decision, documented at the rule.
 * ---------------------------------------------------------------- */

export type PerformanceVerdict = {
  verdict: 'at_least_as_good' | 'worse' | 'unknown';
  /** Which metric decided it, so the finding can quote the number it used. */
  basis: 'roas' | 'cpa' | null;
  campaignValue: number | null;
  referenceValue: number | null;
};

export function comparePerformance(
  campaign: CampaignStats,
  rest: CampaignStats | null,
): PerformanceVerdict {
  if (rest === null) return { verdict: 'unknown', basis: null, campaignValue: null, referenceValue: null };

  // Return on ad spend first: it is the only one of the two that knows a
  // conversion can be worth more than another conversion.
  if (campaign.roas !== null && rest.roas !== null) {
    return {
      verdict: campaign.roas >= rest.roas ? 'at_least_as_good' : 'worse',
      basis: 'roas',
      campaignValue: campaign.roas,
      referenceValue: rest.roas,
    };
  }

  if (campaign.cpa !== null && rest.cpa !== null) {
    return {
      verdict: campaign.cpa <= rest.cpa ? 'at_least_as_good' : 'worse',
      basis: 'cpa',
      campaignValue: campaign.cpa,
      referenceValue: rest.cpa,
    };
  }

  return { verdict: 'unknown', basis: null, campaignValue: null, referenceValue: null };
}

function performanceEvidence(
  verdict: PerformanceVerdict,
  vocabulary: PlatformVocabulary,
  currency: string | null,
): Evidence[] {
  if (verdict.basis === 'roas') {
    return [
      { label: 'Campaign return on ad spend', value: `${(verdict.campaignValue as number).toFixed(2)}x` },
      {
        label: 'Rest of account return on ad spend',
        value: `${(verdict.referenceValue as number).toFixed(2)}x`,
      },
    ];
  }
  if (verdict.basis === 'cpa') {
    return [
      {
        label: `Campaign ${vocabulary.costPerConversionLabel}`,
        value: fmtMoney(verdict.campaignValue as number, currency),
      },
      {
        label: `Rest of account ${vocabulary.costPerConversionLabel}`,
        value: fmtMoney(verdict.referenceValue as number, currency),
      },
    ];
  }
  return [
    {
      label: 'Performance check',
      value: 'no conversion data in this export to judge whether the spend was earning its keep',
    },
  ];
}

/* ---------------------------------------------------------------- *
 * Rules
 * ---------------------------------------------------------------- */

const spendNoConversions: DetectionRule = {
  ruleId: 'DET-SPEND-NO-CONV@1',
  code: 'SPEND_NO_CONVERSIONS',
  name: 'Spend with no recorded conversions',
  description:
    'A campaign spent money and recorded exactly zero conversions, and the spend was large enough — measured in conversions the rest of the account would have bought with the same money — for the zero to mean something. Says nothing about whether the cause is the campaign or the tracking.',
  category: 'conversion_performance',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: ['cpa'],
  requiredColumns: ['cost', 'conversions'],
  minimumData: [
    {
      quantity: "conversions the rest of the account's cost per conversion says this spend should have bought",
      of: 'campaign',
      key: 'spendNoConversionsMinExpectedConversions',
      why: 'A campaign that has not yet spent one cost-per-conversion has not spent enough for a zero to be surprising. Filing that at the top of the report as a high-severity finding is noise with a siren attached.',
    },
    {
      quantity: 'share of account spend, used only when the rest of the account recorded no conversions either',
      of: 'campaign',
      key: 'spendNoConversionsMinAccountSpendShare',
      why: 'With no internal cost per conversion to scale by there is nothing to express the floor in, so share of spend stands in. It is still currency-free.',
    },
  ],
  thresholds: [
    {
      key: 'spendNoConversionsMinExpectedConversions',
      kind: 'internal_heuristic',
      describes:
        'One expected conversion, below which the rule stays silent. Chosen by us: it is the smallest spend at which a zero is worth a sentence, not a figure anybody measured.',
    },
    {
      key: 'spendNoConversionsHighSeverityExpectedConversions',
      kind: 'internal_heuristic',
      describes:
        'Three expected conversions, above which the zero files as high rather than medium. Chosen by us.',
    },
    {
      key: 'spendNoConversionsMinAccountSpendShare',
      kind: 'internal_heuristic',
      describes:
        'One per cent of account spend, the fallback floor when the account has no cost per conversion at all. Chosen by us.',
    },
  ],
  severity: 'high',
  confidenceRule:
    'Heuristic, so never high. Medium once the spend covers three times the expected-conversion floor, low at the floor itself.',
  scope: 'campaign',
  metric: 'conversionRate',
  recommendationCode: 'REC_REVIEW_NON_CONVERTING_SPEND',
  version: 1,
  evaluate: ({ campaigns, account, restOfAccount, thresholds, currency, vocabulary, hasColumn }) => {
    // Without a conversions column this is missing data, not a performance
    // problem — MISSING_CONVERSION_TRACKING covers that case instead.
    if (!hasColumn('conversions')) return [];

    const findings: Finding[] = [];
    for (const campaign of campaigns) {
      if (campaign.cost === null || campaign.cost <= 0) continue;
      // `null` is an unreadable or absent cell. Only a recorded zero counts.
      if (campaign.conversions !== 0) continue;

      const rest = restOfAccount(campaign.name);
      const referenceCpa = rest?.cpa ?? null;

      /**
       * A minimum spend in dollars would be wrong in rupees, so the floor is
       * expressed in conversions the rest of the account would have bought
       * with the same money. A campaign that has not yet spent one
       * cost-per-conversion has not spent enough for zero to mean anything,
       * and filing that at the top of the report as a high-severity finding
       * — which is what this rule used to do for $1.20 — is noise with a
       * siren attached.
       */
      let expectedConversions: number | null = null;
      // Hoisted so the finding can report which floor it actually cleared.
      let spendShare: number | null = null;
      if (referenceCpa !== null && referenceCpa > 0) {
        expectedConversions = campaign.cost / referenceCpa;
        if (expectedConversions < thresholds.spendNoConversionsMinExpectedConversions) continue;
      } else {
        // The rest of the account recorded no conversions either, so there is
        // no cost per conversion to scale by. Fall back to share of spend,
        // which is still currency-free.
        spendShare = share(campaign.cost, account.cost);
        if (spendShare === null || spendShare < thresholds.spendNoConversionsMinAccountSpendShare) continue;
      }

      /**
       * High only when the spend bought enough chances that zero is hard to
       * explain, or when the whole account recorded nothing — which is an
       * account-wide tracking or performance failure either way.
       */
      const severity: Severity =
        expectedConversions === null ||
        expectedConversions >= thresholds.spendNoConversionsHighSeverityExpectedConversions
          ? 'high'
          : 'medium';

      const expectedSentence =
        expectedConversions === null
          ? ` No other campaign in this export recorded a ${vocabulary.conversionNoun} either, so there is no internal rate to say how many this spend should have produced.`
          : ` At the rest of the account's ${vocabulary.costPerConversion} of ${fmtMoney(referenceCpa as number, currency)}, that spend covers about ${fmtNum(Math.round(expectedConversions * 10) / 10)} ${expectedConversions < 2 ? vocabulary.conversionNoun : vocabulary.conversionsNoun}.`;

      findings.push(
        finding(spendNoConversions, {
          vocabulary,
          severity,
          title: `${campaign.name} spent budget and recorded no ${vocabulary.conversionsNoun}`,
          explanation: `${campaign.name} spent ${fmtMoney(campaign.cost, currency)} over the reporting period and the export records 0 ${vocabulary.conversionsNoun}.${expectedSentence} Either the campaign is not producing the tracked action, or the action it produces is not being tracked.`,
          affectedCampaigns: [campaign.name],
          /**
           * The pair is in CONVERSIONS, not in the rate named by `metric`:
           * what the rule actually weighed was a recorded zero against the
           * number the rest of the account's cost per conversion predicts.
           * `metric` stays `conversionRate` because that is the published
           * mapping the report layer uses to align a benchmark.
           */
          observedValue: campaign.conversions,
          comparisonValue: expectedConversions,
          comparisonBasis: expectedConversions === null ? null : REST_OF_ACCOUNT_BASIS,
          // A recorded zero, not a ratio. What is projected here is the
          // EXPECTATION on the other side of the comparison, and that is
          // graded as the comparison rather than as the observation.
          derivation: 'observed',
          sample:
            expectedConversions === null
              ? {
                  observed: spendShare ?? 0,
                  floor: thresholds.spendNoConversionsMinAccountSpendShare,
                  // The rule's SECOND floor, so the reason sentence names the
                  // one the finding actually cleared rather than the one the
                  // registry happens to declare first.
                  quantity: 'share of account spend',
                }
              : {
                  observed: expectedConversions,
                  floor: thresholds.spendNoConversionsMinExpectedConversions,
                  // The registry's wording for this floor says "cost per
                  // conversion", which is a column Meta does not have.
                  quantity: `${vocabulary.conversionsNoun} this spend would have bought at the rest of the account's ${vocabulary.costPerConversion}`,
                },
          evidence: [
            { label: 'Cost', value: fmtMoney(campaign.cost, currency) },
            { label: vocabulary.conversionsLabel, value: '0' },
            { label: vocabulary.clicksLabel, value: fmtIntOrAbsent(campaign.clicks) },
            {
              label: `Rest of account ${vocabulary.costPerConversionLabel}`,
              value: referenceCpa === null ? 'not available' : fmtMoney(referenceCpa, currency),
            },
          ],
          limitations: [
            `A zero here can mean no ${vocabulary.conversionsNoun} happened or that conversion tracking is not firing for this campaign. The CSV cannot tell the two apart.`,
            `Conversion lag means recent ${vocabulary.conversionsNoun} may not be attributed yet in this export.`,
            `View-through and cross-device ${vocabulary.conversionsNoun} may be excluded depending on how the report was exported.`,
            vocabulary.conversionDefinitionLimitation,
          ],
        }),
      );
    }
    return findings;
  },
};

/** Concentration needs something to be concentrated against. */
const CONCENTRATION_MIN_CAMPAIGNS = 2;

const spendConcentration: DetectionRule = {
  ruleId: 'DET-SPEND-CONCENTRATION@1',
  code: 'SPEND_CONCENTRATION',
  name: 'One campaign takes most of the account spend',
  description:
    'A single, strict top spender takes at least half of account spend and the file cannot show it returning at least as much as the rest. A statement about exposure — how much of the account depends on one campaign — not about performance.',
  category: 'budget_allocation',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: ['roas', 'cpa'],
  requiredColumns: ['cost'],
  minimumData: [
    {
      quantity: 'campaigns in the export',
      of: 'report',
      key: null,
      why: 'A single-campaign account is trivially 100% concentrated, and saying so is an empty observation.',
    },
  ],
  thresholds: [
    {
      key: 'spendConcentrationShare',
      kind: 'internal_heuristic',
      describes:
        'Half of account spend. Chosen by us. There is no published figure for when concentration becomes risky, because it depends entirely on what the account is for.',
    },
    {
      key: null,
      kind: 'mathematical',
      describes:
        'A tie is not a maximum. Two campaigns on an identical share have no single top spender, so the rule stays silent rather than telling the reader twice that one campaign dominates.',
    },
    {
      key: null,
      kind: 'hard_constraint',
      describes:
        'A share above 100% is arithmetically impossible and means a negative row deflated the denominator. The rule refuses to quote it.',
    },
  ],
  severity: 'medium',
  confidenceRule:
    'Heuristic, so never high. The sample is the number of campaigns the share was taken across: one campaign in ten taking 60% is a stronger claim than one in two.',
  scope: 'campaign',
  metric: null,
  recommendationCode: 'REC_REVIEW_SPEND_CONCENTRATION',
  version: 1,
  evaluate: ({ campaigns, account, restOfAccount, thresholds, currency, vocabulary }) => {
    if (campaigns.length < CONCENTRATION_MIN_CAMPAIGNS) return [];
    const totalCost = account.cost;
    if (totalCost === null || totalCost <= 0) return [];

    // `share` refuses a negative part or a non-positive whole, so a credit row
    // cannot produce "takes 200% of account spend".
    const shares = campaigns
      .map((campaign) => ({ campaign, value: share(campaign.cost, totalCost) }))
      .filter((entry): entry is { campaign: CampaignStats; value: number } => entry.value !== null);
    if (shares.length === 0) return [];

    const maxShare = Math.max(...shares.map((entry) => entry.value));
    /**
     * A tie is not concentration. A 50/50 two-campaign account used to produce
     * two findings, each telling the reader that one campaign dominates while
     * the other finding said the same of the other — so only a single, strict
     * top spender is ever flagged.
     */
    const leaders = shares.filter((entry) => Math.abs(entry.value - maxShare) < 1e-9);
    if (leaders.length !== 1) return [];

    const leader = leaders[0] as { campaign: CampaignStats; value: number };
    if (leader.value < thresholds.spendConcentrationShare) return [];
    /**
     * A share above 100% is arithmetically impossible and means the totals it
     * came from are corrupted — a negative row deflating the denominator.
     * NEGATIVE_VALUES and INVALID_NUMERIC_VALUES report that; quoting the
     * broken number as a finding would not.
     */
    if (leader.value > 1) return [];

    const campaign = leader.campaign;
    const rest = restOfAccount(campaign.name);
    const performance = comparePerformance(campaign, rest);

    /**
     * "Do not automatically classify concentrated spend as bad performance."
     * When the file shows the dominant campaign returning at least as much as
     * everything else, the concentration is the account working as intended
     * and there is nothing to report.
     *
     * When there is no conversion data at all the finding still fires at its
     * declared severity, because this rule is about exposure rather than
     * performance — the account's result depending on one campaign is true
     * whether or not that campaign converts — but the limitation below says
     * plainly that the file cannot show whether it earns its share.
     */
    if (performance.verdict === 'at_least_as_good') return [];

    const sharePct = fmtPct(leader.value * 100);
    const limitations = [
      vocabulary.concentrationBlindSpotLimitation,
      "A high share can be entirely correct when one campaign is the account's main line of business.",
    ];
    if (performance.verdict === 'unknown') {
      limitations.unshift(
        `This export carries no conversion data for this campaign, so the file cannot show whether the concentrated spend is earning its share. The finding is about how much of the account depends on one campaign, not about how well it performed.`,
      );
    }

    return [
      finding(spendConcentration, {
        vocabulary,
        // One number, one value: the title and the evidence row are both
        // formatted from the same figure at the same precision. They used to
        // disagree — "62%" in the title, "61.50%" in the evidence.
        title: `${campaign.name} takes ${sharePct} of account spend`,
        explanation: `${campaign.name} accounts for ${sharePct} of the ${fmtMoney(totalCost, currency)} spent across ${campaigns.length} campaigns. Concentration is not wrong by itself, but it means the account's result depends on this one campaign, so its performance deserves separate scrutiny.`,
        affectedCampaigns: [campaign.name],
        observedValue: leader.value,
        comparisonValue: thresholds.spendConcentrationShare,
        comparisonBasis: 'share of total account spend, against the concentration cutoff',
        // Evidence volume here is how many campaigns the share was taken
        // across, not how far past the cutoff it landed: a share can never be
        // three times a 50% cutoff, so that reading would peg the rule at low
        // forever and tell us nothing.
        sample: { observed: campaigns.length, floor: CONCENTRATION_MIN_CAMPAIGNS },
        evidence: [
          { label: 'Campaign cost', value: fmtMoneyOrAbsent(campaign.cost, currency) },
          { label: 'Account cost', value: fmtMoney(totalCost, currency) },
          { label: 'Share of spend', value: sharePct },
          ...performanceEvidence(performance, vocabulary, currency),
        ],
        limitations,
      }),
    ];
  },
};

const lowCtrVsAccount: DetectionRule = {
  ruleId: 'DET-LOW-CTR-VS-ACCOUNT@1',
  code: 'LOW_CTR_VS_ACCOUNT',
  name: 'Click-through rate below the rest of the account',
  description:
    "A campaign's click-through rate is under half the weighted rate of every other campaign in the file, on enough impressions for the rate to be a signal rather than noise. An internal comparison: it says nothing about how the account compares with other advertisers.",
  category: 'engagement_traffic',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: ['ctr'],
  requiredColumns: ['impressions', 'clicks'],
  minimumData: [
    {
      quantity: 'campaign impressions',
      of: 'campaign',
      key: 'lowCtrMinImpressions',
      why: 'Below the floor a click-through rate is noise — one click either way moves it by whole percentage points.',
    },
  ],
  thresholds: [
    {
      key: 'lowCtrMultiplier',
      kind: 'internal_heuristic',
      describes:
        'Half the rest of the account. Chosen by us. It is a ratio we think is worth a sentence, NOT a figure derived from how widely this account\'s campaigns actually spread.',
    },
    {
      key: 'lowCtrMinImpressions',
      kind: 'internal_heuristic',
      describes:
        'The impression floor, raised on Meta because the same budget buys roughly an order of magnitude more impressions on a CPM-priced feed. Still a number we chose.',
    },
    {
      key: null,
      kind: 'mathematical',
      describes:
        'The rest of the account must have a click-through rate above zero. A ratio against zero is undefined, not infinite.',
    },
  ],
  severity: 'medium',
  confidenceRule:
    'Heuristic, so never high. Medium at three times the impression floor, low at the floor itself.',
  scope: 'campaign',
  metric: 'ctr',
  recommendationCode: 'REC_INVESTIGATE_LOW_CTR',
  version: 1,
  evaluate: ({ campaigns, restOfAccount, thresholds, vocabulary }) => {
    const findings: Finding[] = [];
    for (const campaign of campaigns) {
      if (campaign.ctr === null) continue;
      if ((campaign.impressions ?? 0) < thresholds.lowCtrMinImpressions) continue;

      const rest = restOfAccount(campaign.name);
      const referenceCtr = rest?.ctr ?? null;
      if (rest === null || referenceCtr === null || referenceCtr <= 0) continue;
      const cutoff = referenceCtr * thresholds.lowCtrMultiplier;
      if (campaign.ctr >= cutoff) continue;

      findings.push(
        finding(lowCtrVsAccount, {
          vocabulary,
          title: `${campaign.name} has a low ${vocabulary.ctrNoun} compared with the rest of this account`,
          explanation: `${campaign.name} has a ${vocabulary.ctrAbbreviation} of ${fmtPct(campaign.ctr)}, below ${(thresholds.lowCtrMultiplier * 100).toFixed(0)}% of the weighted ${fmtPct(referenceCtr)} recorded by ${otherCampaignsLabel(rest.rows)} in this account (${fmtInt(rest.clicks as number)} ${vocabulary.clicksNoun} / ${fmtInt(rest.impressions as number)} impressions). ${NOT_A_BENCHMARK} It says nothing about how this account compares with other advertisers.`,
          affectedCampaigns: [campaign.name],
          observedValue: campaign.ctr,
          comparisonValue: referenceCtr,
          comparisonBasis: REST_OF_ACCOUNT_BASIS,
          sample: { observed: campaign.impressions ?? 0, floor: thresholds.lowCtrMinImpressions },
          evidence: [
            { label: `Campaign ${vocabulary.ctrAbbreviation}`, value: fmtPct(campaign.ctr) },
            {
              label: `Rest of account ${vocabulary.ctrAbbreviation} (weighted)`,
              value: fmtPct(referenceCtr),
            },
            INTERNAL_COMPARISON_EVIDENCE,
            { label: 'Campaign impressions', value: fmtIntOrAbsent(campaign.impressions) },
            { label: `Campaign ${vocabulary.clicksNoun}`, value: fmtIntOrAbsent(campaign.clicks) },
          ],
          limitations: [
            UNIFORMLY_WEAK_LIMITATION,
            vocabulary.ctrDriversLimitation,
            vocabulary.deliveryMixLimitation,
          ],
        }),
      );
    }
    return findings;
  },
};

const highCpaVsAccount: DetectionRule = {
  ruleId: 'DET-HIGH-CPA-VS-ACCOUNT@1',
  code: 'HIGH_CPA_VS_ACCOUNT',
  name: 'Cost per conversion above the rest of the account',
  description:
    'A campaign pays more than twice the weighted cost per conversion of every other campaign in the file, on enough clicks of its own and enough conversions in the reference for both figures to be stable. Conversions are not weighted by value here, so an expensive conversion may still be the profitable one.',
  category: 'performance_efficiency',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: ['cpa'],
  requiredColumns: ['cost', 'clicks', 'conversions'],
  minimumData: [
    {
      quantity: 'campaign clicks',
      of: 'campaign',
      key: 'highCpaMinCampaignClicks',
      why: 'Three clicks and one conversion produce a cost per conversion that is one lucky click away from infinity. The rule used to publish exactly that, as long as the account had three conversions somewhere.',
    },
    {
      quantity: 'conversions in the rest of the account',
      of: 'rest_of_account',
      key: 'highCpaMinAccountConversions',
      why: 'Below this the reference figure is itself one or two conversions, and comparing against it measures luck.',
    },
  ],
  thresholds: [
    {
      key: 'highCpaMultiplier',
      kind: 'internal_heuristic',
      describes: 'Twice the rest of the account. Chosen by us; no source says 2x is the line.',
    },
    {
      key: 'highCpaMinCampaignClicks',
      kind: 'internal_heuristic',
      describes: 'The campaign-side click floor. Chosen by us.',
    },
    {
      key: 'highCpaMinAccountConversions',
      kind: 'internal_heuristic',
      describes: 'The reference-side conversion floor. Chosen by us.',
    },
    {
      key: null,
      kind: 'mathematical',
      describes:
        'The rest of the account must have a cost per conversion above zero. A multiple of zero is zero, and every campaign would clear it.',
    },
  ],
  severity: 'medium',
  confidenceRule:
    'Heuristic, so never high. Medium at three times the campaign click floor, low at the floor itself.',
  scope: 'campaign',
  metric: 'cpa',
  recommendationCode: 'REC_INVESTIGATE_HIGH_CPA',
  version: 1,
  evaluate: ({ campaigns, restOfAccount, thresholds, currency, vocabulary, hasColumn }) => {
    if (!hasColumn('conversions')) return [];

    const findings: Finding[] = [];
    for (const campaign of campaigns) {
      if (campaign.cpa === null) continue;
      /**
       * A campaign-level floor, not just an account-level one. Three clicks
       * and one conversion produces a cost per conversion that is one lucky
       * click away from infinity, and the rule used to publish it as a
       * finding as long as the ACCOUNT had three conversions somewhere.
       */
      if ((campaign.clicks ?? 0) < thresholds.highCpaMinCampaignClicks) continue;

      const rest = restOfAccount(campaign.name);
      const referenceCpa = rest?.cpa ?? null;
      if (rest === null || referenceCpa === null || referenceCpa <= 0) continue;
      if ((rest.conversions ?? 0) < thresholds.highCpaMinAccountConversions) continue;

      const cutoff = referenceCpa * thresholds.highCpaMultiplier;
      if (campaign.cpa <= cutoff) continue;

      findings.push(
        finding(highCpaVsAccount, {
          vocabulary,
          title: `${campaign.name} costs more per ${vocabulary.conversionNoun} than the rest of this account`,
          explanation: `${campaign.name} has a ${vocabulary.costPerConversion} of ${fmtMoney(campaign.cpa, currency)}, more than ${thresholds.highCpaMultiplier}x the weighted ${fmtMoney(referenceCpa, currency)} recorded by ${otherCampaignsLabel(rest.rows)} in this account (${fmtMoney(rest.cost as number, currency)} / ${fmtNum(rest.conversions as number)} ${vocabulary.conversionsNoun}). ${NOT_A_BENCHMARK}`,
          affectedCampaigns: [campaign.name],
          observedValue: campaign.cpa,
          comparisonValue: referenceCpa,
          comparisonBasis: REST_OF_ACCOUNT_BASIS,
          sample: {
            observed: campaign.clicks ?? 0,
            floor: thresholds.highCpaMinCampaignClicks,
            quantity: `campaign ${vocabulary.clicksNoun}`,
          },
          evidence: [
            { label: `Campaign ${vocabulary.costPerConversionLabel}`, value: fmtMoney(campaign.cpa, currency) },
            {
              label: `Rest of account ${vocabulary.costPerConversionLabel} (weighted)`,
              value: fmtMoney(referenceCpa, currency),
            },
            { label: `Campaign ${vocabulary.conversionsNoun}`, value: fmtNum(campaign.conversions as number) },
            { label: `Campaign ${vocabulary.clicksNoun}`, value: fmtIntOrAbsent(campaign.clicks) },
            INTERNAL_COMPARISON_EVIDENCE,
          ],
          limitations: [
            `${vocabulary.conversionsNoun[0]!.toUpperCase()}${vocabulary.conversionsNoun.slice(1)} are not weighted by value here. A campaign with a high ${vocabulary.costPerConversion} can still be the most profitable if what it sells is worth more.`,
            `Campaigns at different funnel stages are expected to have different ${vocabulary.costPerConversion} figures; the export does not identify funnel stage.`,
            vocabulary.conversionDefinitionLimitation,
            csvScopeLimitation(vocabulary),
          ],
        }),
      );
    }
    return findings;
  },
};

const highCpcVsAccount: DetectionRule = {
  ruleId: 'DET-HIGH-CPC-VS-ACCOUNT@1',
  code: 'HIGH_CPC_VS_ACCOUNT',
  name: 'Cost per click above the rest of the account',
  description:
    'A campaign pays more than twice the weighted cost per click of every other campaign, AND the file does not show it returning at least as much as the rest. An expensive click that pays for itself is the account working, so that case is not reported at all; with no conversion data either way the finding drops to info.',
  category: 'performance_efficiency',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: ['cpc', 'roas', 'cpa'],
  requiredColumns: ['cost', 'clicks'],
  minimumData: [
    {
      quantity: 'campaign clicks',
      of: 'campaign',
      key: 'highCpcMinClicks',
      why: 'An average cost per click over a handful of clicks is one auction, not a rate.',
    },
  ],
  thresholds: [
    {
      key: 'highCpcMultiplier',
      kind: 'internal_heuristic',
      describes: 'Twice the rest of the account. Chosen by us.',
    },
    {
      key: 'highCpcMinClicks',
      kind: 'internal_heuristic',
      describes: 'The click floor. Chosen by us.',
    },
    {
      key: null,
      kind: 'mathematical',
      describes: 'The rest of the account must have a cost per click above zero for a multiple of it to mean anything.',
    },
  ],
  severity: 'low',
  confidenceRule:
    'Heuristic, so never high. Medium at three times the click floor, low at the floor itself — including when the finding has already been downgraded to info for want of conversion data.',
  scope: 'campaign',
  metric: 'cpc',
  recommendationCode: 'REC_INVESTIGATE_HIGH_CPC',
  version: 1,
  evaluate: ({ campaigns, restOfAccount, thresholds, currency, vocabulary }) => {
    const findings: Finding[] = [];
    for (const campaign of campaigns) {
      if (campaign.cpc === null) continue;
      if ((campaign.clicks ?? 0) < thresholds.highCpcMinClicks) continue;

      const rest = restOfAccount(campaign.name);
      const referenceCpc = rest?.cpc ?? null;
      if (rest === null || referenceCpc === null || referenceCpc <= 0) continue;
      if (campaign.cpc <= referenceCpc * thresholds.highCpcMultiplier) continue;

      const performance = comparePerformance(campaign, rest);

      /**
       * "Do not flag a campaign simply because its CPC is higher if the
       * campaign is producing sufficiently valuable conversions." A click
       * costs what the traffic is worth; expensive clicks that return more
       * than the rest of the account are the account working, not a finding.
       */
      if (performance.verdict === 'at_least_as_good') continue;

      /**
       * With no conversion data the file cannot establish either way, and this
       * rule's entire claim is about cost efficiency. Absence of evidence does
       * not make the campaign fine, so the observation is still reported — but
       * at `info`, because all that can honestly be said is "this is an outlier
       * worth a look", not "this is costing you money".
       */
      const severity: Severity = performance.verdict === 'unknown' ? 'info' : 'low';
      const unknownSentence =
        performance.verdict === 'unknown'
          ? ` This export carries no conversion data for this campaign, so the file cannot show whether the more expensive ${vocabulary.clicksNoun} were worth more. It is reported as an outlier to check, not as waste.`
          : '';

      findings.push(
        finding(highCpcVsAccount, {
          vocabulary,
          severity,
          title: `${campaign.name} pays more per click than the rest of this account`,
          explanation: `${campaign.name} has an average ${vocabulary.costPerClick} of ${fmtMoney(campaign.cpc, currency)}, more than ${thresholds.highCpcMultiplier}x the weighted ${fmtMoney(referenceCpc, currency)} paid by ${otherCampaignsLabel(rest.rows)} in this account (${fmtMoney(rest.cost as number, currency)} / ${fmtInt(rest.clicks as number)} ${vocabulary.clicksNoun}).${unknownSentence} ${NOT_A_BENCHMARK}`,
          affectedCampaigns: [campaign.name],
          observedValue: campaign.cpc,
          comparisonValue: referenceCpc,
          comparisonBasis: REST_OF_ACCOUNT_BASIS,
          sample: {
            observed: campaign.clicks ?? 0,
            floor: thresholds.highCpcMinClicks,
            quantity: `campaign ${vocabulary.clicksNoun}`,
          },
          evidence: [
            { label: `Campaign ${vocabulary.costPerClick}`, value: fmtMoney(campaign.cpc, currency) },
            {
              label: `Rest of account ${vocabulary.costPerClick} (weighted)`,
              value: fmtMoney(referenceCpc, currency),
            },
            { label: `Campaign ${vocabulary.clicksNoun}`, value: fmtIntOrAbsent(campaign.clicks) },
            ...performanceEvidence(performance, vocabulary, currency),
            INTERNAL_COMPARISON_EVIDENCE,
          ],
          limitations: [
            `A higher ${vocabulary.costPerClick} is not a problem on its own — it is only a problem if the traffic does not convert well enough to justify it.`,
            vocabulary.cpcDriversLimitation,
          ],
        }),
      );
    }
    return findings;
  },
};

const lowConversionRateVsAccount: DetectionRule = {
  ruleId: 'DET-LOW-CVR-VS-ACCOUNT@1',
  code: 'LOW_CONVERSION_RATE_VS_ACCOUNT',
  name: 'Conversion rate below the rest of the account',
  description:
    'A campaign converts at under half the weighted rate of every other campaign in the file, on enough clicks for the rate to mean something. A rate of zero may be tracking rather than traffic, and the finding says so.',
  category: 'conversion_performance',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: ['conversionRate'],
  requiredColumns: ['clicks', 'conversions'],
  minimumData: [
    {
      quantity: 'campaign clicks',
      of: 'campaign',
      key: 'lowConversionRateMinClicks',
      why: 'A conversion rate over a handful of clicks moves in whole percentage points with every visit.',
    },
  ],
  thresholds: [
    {
      key: 'lowConversionRateMultiplier',
      kind: 'internal_heuristic',
      describes: 'Half the rest of the account. Chosen by us.',
    },
    {
      key: 'lowConversionRateMinClicks',
      kind: 'internal_heuristic',
      describes: 'The click floor. Chosen by us.',
    },
    {
      key: null,
      kind: 'mathematical',
      describes:
        'The rest of the account must convert above zero. If nothing in the account converted there is no internal rate to be below.',
    },
  ],
  severity: 'medium',
  confidenceRule:
    'Heuristic, so never high. Medium at three times the click floor, low at the floor itself.',
  scope: 'campaign',
  metric: 'conversionRate',
  recommendationCode: 'REC_INVESTIGATE_LOW_CONVERSION_RATE',
  version: 1,
  evaluate: ({ campaigns, restOfAccount, thresholds, vocabulary, hasColumn }) => {
    if (!hasColumn('conversions')) return [];

    const findings: Finding[] = [];
    for (const campaign of campaigns) {
      if (campaign.conversionRate === null) continue;
      if ((campaign.clicks ?? 0) < thresholds.lowConversionRateMinClicks) continue;

      const rest = restOfAccount(campaign.name);
      const referenceRate = rest?.conversionRate ?? null;
      if (rest === null || referenceRate === null || referenceRate <= 0) continue;
      if (campaign.conversionRate >= referenceRate * thresholds.lowConversionRateMultiplier) continue;

      findings.push(
        finding(lowConversionRateVsAccount, {
          vocabulary,
          title: `${campaign.name} converts at a lower rate than the rest of this account`,
          explanation: `${campaign.name} converts ${fmtPct(campaign.conversionRate)} of its ${vocabulary.clicksNoun}, below ${(thresholds.lowConversionRateMultiplier * 100).toFixed(0)}% of the weighted ${fmtPct(referenceRate)} recorded by ${otherCampaignsLabel(rest.rows)} in this account (${fmtNum(rest.conversions as number)} ${vocabulary.conversionsNoun} / ${fmtInt(rest.clicks as number)} ${vocabulary.clicksNoun}). ${NOT_A_BENCHMARK}`,
          affectedCampaigns: [campaign.name],
          observedValue: campaign.conversionRate,
          comparisonValue: referenceRate,
          comparisonBasis: REST_OF_ACCOUNT_BASIS,
          sample: {
            observed: campaign.clicks ?? 0,
            floor: thresholds.lowConversionRateMinClicks,
            quantity: `campaign ${vocabulary.clicksNoun}`,
          },
          evidence: [
            { label: `Campaign ${vocabulary.conversionRateLabel}`, value: fmtPct(campaign.conversionRate) },
            {
              label: `Rest of account ${vocabulary.conversionRateLabel} (weighted)`,
              value: fmtPct(referenceRate),
            },
            { label: `Campaign ${vocabulary.clicksNoun}`, value: fmtIntOrAbsent(campaign.clicks) },
            { label: `Campaign ${vocabulary.conversionsNoun}`, value: fmtNum(campaign.conversions as number) },
            INTERNAL_COMPARISON_EVIDENCE,
          ],
          limitations: [
            'The landing page, offer and audience behind these clicks are not in the export, so the cause cannot be determined here.',
            vocabulary.conversionDefinitionLimitation,
            `A ${vocabulary.conversionRateNoun} of zero may mean tracking is not firing for this campaign rather than that the traffic is poor.`,
          ],
        }),
      );
    }
    return findings;
  },
};

const clicksNoImpressions: DetectionRule = {
  ruleId: 'DET-CLICKS-NO-IMPR@1',
  code: 'CLICKS_NO_IMPRESSIONS',
  name: 'Clicks recorded against zero impressions',
  description:
    'A campaign records clicks but no impressions. A click cannot happen without an impression, so this is an integrity problem in the export — not a performance one — and every rate derived from the campaign is unreliable.',
  category: 'data_quality',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: [],
  requiredColumns: ['impressions', 'clicks'],
  minimumData: [],
  thresholds: [
    {
      key: null,
      kind: 'hard_constraint',
      describes:
        'A click requires an impression. Clicks above zero against impressions of zero is structurally impossible whatever the account is doing, so there is no cutoff to pick and nothing to tune.',
    },
  ],
  severity: 'high',
  confidenceRule:
    'High, always. The claim is that two numbers in the file contradict each other, which is visible in the file; no sample size can soften it.',
  scope: 'campaign',
  metric: null,
  recommendationCode: 'REC_VERIFY_CLICKS_WITHOUT_IMPRESSIONS',
  version: 1,
  evaluate: ({ campaigns, vocabulary }) => {
    const hits = campaigns.filter((c) => (c.clicks ?? 0) > 0 && c.impressions === 0);
    return hits.map((c) =>
      finding(clicksNoImpressions, {
        vocabulary,
        title: `${c.name} reports ${vocabulary.clicksNoun} with zero impressions`,
        explanation: `${c.name} records ${fmtInt(c.clicks as number)} ${vocabulary.clicksNoun} against 0 impressions. A click cannot happen without an impression, so this is a data integrity problem in the export — most often a date range mismatch, a filtered or segmented report, or columns pulled from two different reports. Any rate calculated for this campaign is unreliable.`,
        affectedCampaigns: [c.name],
        observedValue: c.clicks,
        comparisonValue: c.impressions,
        comparisonBasis: 'impressions recorded for the same campaign',
        sample: { observed: c.clicks as number, floor: 1 },
        evidence: [
          { label: vocabulary.clicksLabel, value: fmtInt(c.clicks as number) },
          { label: 'Impressions', value: '0' },
        ],
        limitations: [
          'The CSV cannot show why the figures disagree. Re-exporting the report over a single date range is the only way to confirm the real numbers.',
          `${vocabulary.ctrAbbreviation[0]!.toUpperCase()}${vocabulary.ctrAbbreviation.slice(1)} cannot be calculated for this campaign, so it is excluded from ${vocabulary.ctrNoun} comparisons.`,
        ],
      }),
    );
  },
};

/**
 * How improbable zero clicks is, if this campaign had drawn clicks at the rest
 * of the account's rate.
 *
 * `(1 - p)^n` under a model that treats each impression as an independent
 * chance to click. That model is wrong — the same person is shown an ad
 * repeatedly, and impressions within one campaign are correlated — so the
 * finding quotes it as an order of magnitude and says the model out loud.
 * It replaces the sentence "at this impression volume that is unlikely to be
 * chance", which asserted a significance test nobody had run against a
 * threshold somebody had typed in by hand.
 */
export function zeroClickProbability(impressions: number, referenceCtrPercent: number): number | null {
  if (!Number.isFinite(impressions) || impressions <= 0) return null;
  const p = referenceCtrPercent / 100;
  if (!Number.isFinite(p) || p <= 0 || p >= 1) return null;
  const value = Math.exp(impressions * Math.log1p(-p));
  return Number.isFinite(value) ? value : null;
}

const impressionsNoClicks: DetectionRule = {
  ruleId: 'DET-IMPR-NO-CLICKS@1',
  code: 'IMPRESSIONS_NO_CLICKS',
  name: 'Impressions served with no clicks at all',
  description:
    'A campaign served enough impressions for a zero-click result to be worth reporting, and recorded none. When the rest of the account draws clicks at a rate that makes the zero improbable, the finding says how improbable and names the model it used.',
  category: 'engagement_traffic',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: ['ctr'],
  requiredColumns: ['impressions', 'clicks'],
  minimumData: [
    {
      quantity: 'campaign impressions',
      of: 'campaign',
      key: 'impressionsNoClicksMinImpressions',
      why: 'Zero clicks on a few hundred impressions is ordinary. The floor is what makes the zero worth a sentence.',
    },
  ],
  thresholds: [
    {
      key: 'impressionsNoClicksMinImpressions',
      kind: 'internal_heuristic',
      describes:
        'The impression floor the finding needs before zero clicks is reportable, raised on Meta for the same CPM reason as the CTR floor. Chosen by us.',
    },
    {
      key: 'impressionsNoClicksUnlikelihood',
      kind: 'statistical',
      /**
       * The ONLY genuinely distribution-derived number in this file, and it is
       * labelled `statistical` for one specific reason: the probability it is
       * compared against is computed from `p`, the click rate THIS ACCOUNT
       * actually recorded, not from anything we picked. The 1-in-1,000 cutoff
       * is ours, but what it is applied to is the account's own behaviour.
       *
       * It governs WORDING, not firing: clearing it adds the improbability
       * sentence and makes the finding's `thresholdKind` `statistical`; not
       * clearing it leaves the finding on the heuristic impression floor.
       */
      describes:
        "How improbable zero clicks has to be, against the rest of the account's own measured click rate, before the finding says so out loud. Derived from the account's distribution, under a model that treats each impression as independent — which the finding admits is wrong, so the figure is quoted as an order of magnitude and never as a significance test.",
    },
  ],
  severity: 'medium',
  confidenceRule:
    'Medium at best. The impression floor is heuristic; the improbability is statistical but derived from this account alone, and an account cannot corroborate itself. Low at the floor itself.',
  scope: 'campaign',
  metric: 'ctr',
  recommendationCode: 'REC_REVIEW_IMPRESSIONS_WITHOUT_CLICKS',
  version: 1,
  evaluate: ({ campaigns, restOfAccount, thresholds, currency, vocabulary }) => {
    const findings: Finding[] = [];
    for (const campaign of campaigns) {
      if (campaign.impressions === null) continue;
      if (campaign.impressions < thresholds.impressionsNoClicksMinImpressions) continue;
      if (campaign.clicks !== 0) continue;

      const rest = restOfAccount(campaign.name);
      const referenceCtr = rest?.ctr ?? null;
      const probability =
        referenceCtr === null ? null : zeroClickProbability(campaign.impressions, referenceCtr);
      const isUnlikely = probability !== null && probability < thresholds.impressionsNoClicksUnlikelihood;

      const unlikelySentence = isUnlikely
        ? ` The rest of this account draws ${vocabulary.clicksNoun} at ${fmtPct(referenceCtr as number)}. If this campaign drew them at the same rate, zero in ${fmtInt(campaign.impressions)} impressions would be rarer than ${oneIn(thresholds.impressionsNoClicksUnlikelihood)} — on a simple model that treats every impression as an independent chance to click.`
        : '';

      const evidence: Evidence[] = [
        { label: 'Impressions', value: fmtInt(campaign.impressions) },
        { label: vocabulary.clicksLabel, value: '0' },
        { label: 'Cost', value: fmtMoneyOrAbsent(campaign.cost, currency) },
      ];
      if (referenceCtr !== null) {
        evidence.push({
          label: `Rest of account ${vocabulary.ctrAbbreviation} (weighted)`,
          value: fmtPct(referenceCtr),
        });
      }

      const limitations = [
        vocabulary.servingSurfaceLimitation,
        vocabulary.lowClickSurfaceLimitation,
      ];
      if (isUnlikely) {
        limitations.push(
          'Impressions are not independent — the same person can be shown an ad repeatedly — so the figure above is an order of magnitude, not a significance test.',
        );
      }

      findings.push(
        finding(impressionsNoClicks, {
          vocabulary,
          title: `${campaign.name} was shown ${fmtInt(campaign.impressions)} times and received no ${vocabulary.clicksNoun}`,
          explanation: `${campaign.name} served ${fmtInt(campaign.impressions)} impressions and recorded 0 ${vocabulary.clicksNoun}, a ${vocabulary.ctrNoun} of 0%.${unlikelySentence} The ads are being shown and are not being acted on.`,
          affectedCampaigns: [campaign.name],
          // Heuristic until the account's own click rate makes the zero
          // improbable; a statistic once it does, because that is the point at
          // which the claim rests on the account's distribution rather than on
          // an impression count we chose.
          thresholdKind: isUnlikely ? 'statistical' : 'internal_heuristic',
          // The campaign's click-through rate, which zero clicks pins at 0.
          observedValue: 0,
          // Counted, not calculated: the zero is in the file. The probability
          // the finding quotes IS modelled, which is why the sentence names
          // the model — but that figure is the threshold story, not the
          // observation.
          derivation: 'observed',
          comparisonValue: referenceCtr,
          comparisonBasis: referenceCtr === null ? null : REST_OF_ACCOUNT_BASIS,
          sample: {
            observed: campaign.impressions,
            floor: thresholds.impressionsNoClicksMinImpressions,
          },
          evidence,
          limitations,
        }),
      );
    }
    return findings;
  },
};

const zeroImpressions: DetectionRule = {
  ruleId: 'DET-ZERO-IMPR@1',
  code: 'ZERO_IMPRESSIONS',
  name: 'Campaign did not serve during the period',
  description:
    'A campaign appears in the export with no impressions, no clicks and no spend. It contributes nothing either way, and the file cannot say why it did not serve.',
  category: 'engagement_traffic',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: [],
  requiredColumns: ['impressions'],
  minimumData: [],
  thresholds: [
    {
      key: null,
      kind: 'mathematical',
      describes:
        'Zero impressions with zero clicks and zero cost IS not having served. It follows from the definition of the three columns; there is no cutoff to choose.',
    },
  ],
  severity: 'low',
  confidenceRule:
    'High that the campaign did not serve — the three zeros say so. The finding deliberately makes no claim about WHY, which is where the uncertainty actually sits, and that is carried in `limitations` rather than discounted out of the confidence.',
  scope: 'campaign',
  metric: null,
  recommendationCode: 'REC_REVIEW_NON_SERVING_CAMPAIGNS',
  version: 1,
  evaluate: ({ campaigns, currency, vocabulary }) => {
    const hits = campaigns.filter(
      (c) => c.impressions === 0 && (c.cost === null || c.cost === 0) && (c.clicks === null || c.clicks === 0),
    );
    return hits.map((c) =>
      finding(zeroImpressions, {
        vocabulary,
        title: `${c.name} did not serve during this period`,
        explanation: `${c.name} appears in the export with 0 impressions and no spend. It is most likely ${vocabulary.nonServingReasons}. It contributes nothing to the account's results either way.`,
        affectedCampaigns: [c.name],
        observedValue: c.impressions,
        comparisonValue: null,
        comparisonBasis: null,
        sample: null,
        evidence: [
          { label: 'Impressions', value: '0' },
          { label: 'Cost', value: fmtMoneyOrAbsent(c.cost, currency) },
        ],
        limitations: [
          'The export does not carry campaign status, budget or policy state, so the reason it did not serve cannot be established from this file.',
          'A campaign may be deliberately paused, in which case nothing is wrong.',
        ],
      }),
    );
  },
};

function campaignColumnList(
  hasColumn: (column: ReportColumn) => boolean,
  vocabulary: PlatformVocabulary,
): string {
  const columns: NumericField[] = ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue'];
  const present = columns.filter((column) => hasColumn(column as ReportColumn));
  return present.length === 0 ? 'none' : present.map((column) => vocabulary.fieldLabels[column]).join(', ');
}

const missingConversionTracking: DetectionRule = {
  ruleId: 'DET-NO-CONV-TRACKING@1',
  code: 'MISSING_CONVERSION_TRACKING',
  name: 'No conversion column in the export',
  description:
    'The export carries no conversions column at all, so no conversion metric can be computed. Reported as missing data — the audit CANNOT assess conversion performance — and never as poor performance.',
  category: 'tracking_coverage',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: [],
  // Deliberately empty: this is the rule that fires ON the absence of a
  // column, so a required-column list would describe the one case it must not
  // sit out.
  requiredColumns: [],
  minimumData: [],
  thresholds: [
    {
      key: null,
      kind: 'mathematical',
      describes:
        'Conversion rate, cost per conversion and return on ad spend are all defined in terms of conversions. With no conversions column every one of them is undefined. That is a definition, not a judgement about the account.',
    },
  ],
  severity: 'high',
  confidenceRule:
    'High. The column is either in the file or it is not, and nothing is being estimated. Nothing is compared, so `comparisonBasis` is null.',
  scope: 'account',
  metric: null,
  recommendationCode: 'REC_ESTABLISH_CONVERSION_TRACKING',
  version: 1,
  evaluate: ({ hasColumn, campaigns, account, currency, vocabulary }) => {
    if (hasColumn('conversions')) return [];
    return [
      finding(missingConversionTracking, {
        vocabulary,
        title: `No ${vocabulary.conversionsColumn} in this export, so conversion performance cannot be assessed`,
        explanation: `This file has no ${vocabulary.conversionsColumn}. That means this audit cannot assess ${vocabulary.conversionRateNoun}, ${vocabulary.costPerConversion} or return on ad spend — not that those results are poor. The column may have been left out of the export, or conversion tracking may not be configured. Until that data is available, every judgement in this report is limited to ${vocabulary.clicksNoun}, impressions and cost.`,
        affectedCampaigns: campaigns.map((c) => c.name),
        // Nothing was measured and nothing was compared: the finding is that a
        // column is absent. Inventing a 0 here would be the exact confusion
        // between "missing" and "none" this file exists to prevent.
        observedValue: null,
        comparisonValue: null,
        comparisonBasis: null,
        sample: null,
        // The absence IS the finding. Mechanism and observation are the same
        // thing here, which is the only case besides a broken-file constraint
        // where this engine states a cause outright.
        absenceIsTheObservation: true,
        evidence: [
          { label: vocabulary.conversionsLabel, value: 'not present in the export' },
          { label: 'Columns recognised', value: campaignColumnList(hasColumn, vocabulary) },
          { label: 'Account cost', value: fmtMoneyOrAbsent(account.cost, currency) },
        ],
        limitations: [
          `We cannot tell from the file whether conversion tracking is missing in the ad account or merely absent from this export. Re-exporting with the ${vocabulary.conversionsColumn} is the first check.`,
          'No statement about conversion performance, good or bad, can be made from this file.',
        ],
      }),
    ];
  },
};

const missingConversionValue: DetectionRule = {
  ruleId: 'DET-NO-CONV-VALUE@1',
  code: 'MISSING_CONVERSION_VALUE',
  name: 'Conversions tracked but carrying no value',
  description:
    'Conversions are exported but conversion value is not, so return on ad spend cannot be calculated and cost efficiency can only be judged on a metric that treats every conversion as equally valuable. A reporting gap, not a performance problem.',
  category: 'tracking_coverage',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: [],
  requiredColumns: ['conversions'],
  minimumData: [],
  thresholds: [
    {
      key: null,
      kind: 'mathematical',
      describes:
        'Return on ad spend is value over cost. With no value column the numerator does not exist, so the metric is undefined — and estimating a value per conversion to fill it would be inventing data.',
    },
  ],
  severity: 'medium',
  confidenceRule: 'High. A column is present or absent; nothing is estimated and nothing is compared.',
  scope: 'account',
  metric: 'roas',
  recommendationCode: 'REC_ADD_CONVERSION_VALUES',
  version: 1,
  evaluate: ({ hasColumn, campaigns, account, currency, vocabulary }) => {
    if (!hasColumn('conversions')) return [];
    if (hasColumn('conversionValue')) return [];
    return [
      finding(missingConversionValue, {
        vocabulary,
        title: `${vocabulary.conversionsLabel} are tracked but carry no value, so return on ad spend cannot be calculated`,
        explanation: `The export records ${vocabulary.conversionsNoun} but has no ${vocabulary.conversionValueColumn}. Without a value per ${vocabulary.conversionNoun} there is no way to calculate return on ad spend, so cost efficiency can only be judged on ${vocabulary.costPerConversion}, which treats every ${vocabulary.conversionNoun} as equally valuable. This is a reporting gap, not a performance problem.`,
        affectedCampaigns: campaigns.map((c) => c.name),
        observedValue: null,
        comparisonValue: null,
        comparisonBasis: null,
        sample: null,
        absenceIsTheObservation: true,
        evidence: [
          { label: 'Value column', value: 'not present in the export' },
          {
            label: `Account ${vocabulary.conversionsNoun}`,
            value: account.conversions === null ? 'not in export' : fmtNum(account.conversions),
          },
          { label: 'Account cost', value: fmtMoneyOrAbsent(account.cost, currency) },
        ],
        limitations: [
          `Return on ad spend is not estimated. Assigning an assumed value per ${vocabulary.conversionNoun} would be inventing data.`,
          'Values may exist in the ad account and simply be absent from this export.',
        ],
      }),
    ];
  },
};

const duplicateCampaignRows: DetectionRule = {
  ruleId: 'DET-DUPLICATE-ROWS@1',
  code: 'DUPLICATE_CAMPAIGN_ROWS',
  name: 'A campaign name appears on more than one row',
  description:
    'One or more campaign names occur on several rows. The rows are summed so the totals stay right, but a repeated name usually means the export carries an extra breakdown, and the period it covers may not be what the reader expects.',
  category: 'data_quality',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: [],
  requiredColumns: ['campaign'],
  minimumData: [],
  thresholds: [
    {
      key: null,
      kind: 'mathematical',
      describes:
        'A campaign-level export has one row per campaign by definition. A name on two rows means the file is not the shape it claims to be. Counting rows is arithmetic, not a judgement.',
    },
  ],
  severity: 'medium',
  confidenceRule: 'High that the rows repeat — they are counted. The finding makes no claim about WHY they repeat.',
  scope: 'account',
  metric: null,
  recommendationCode: 'REC_RESOLVE_DUPLICATE_ROWS',
  version: 1,
  evaluate: ({ report, vocabulary }) => {
    const groups = groupByCampaign(report.rows);
    const duplicated = [...groups.entries()].filter(([, rows]) => rows.length > 1);
    if (duplicated.length === 0) return [];
    const names = duplicated.map(([name]) => name);
    const extraRows = duplicated.reduce((total, [, rows]) => total + rows.length - 1, 0);
    return [
      finding(duplicateCampaignRows, {
        vocabulary,
        title: `${names.length} campaign name${names.length === 1 ? ' appears' : 's appear'} on more than one row`,
        explanation: `${names.length} campaign name${names.length === 1 ? '' : 's'} occur on multiple rows (${extraRows} extra row${extraRows === 1 ? '' : 's'} in total). Those rows have been summed so the totals are correct, but a repeated name usually means the report was exported with an extra breakdown — ${vocabulary.segmentExamples} — rather than one row per campaign. If that is the case, the date range covered may not be what you expect.`,
        affectedCampaigns: names,
        observedValue: extraRows,
        comparisonValue: report.rows.length,
        comparisonBasis: 'rows in the export',
        sample: { observed: extraRows, floor: 1 },
        evidence: [
          { label: 'Campaigns with repeated rows', value: names.join(', ') },
          { label: 'Extra rows', value: String(extraRows) },
          { label: 'Rows in file', value: String(report.rows.length) },
        ],
        limitations: [
          'The export does not say what the rows were segmented by, so we cannot confirm whether the duplicates are a segmented report or two genuinely different campaigns sharing a name.',
          'Summing is the right treatment for totals but hides any variation between the duplicate rows.',
        ],
      }),
    ];
  },
};

const invalidNumericValues: DetectionRule = {
  ruleId: 'DET-INVALID-NUMERIC@1',
  code: 'INVALID_NUMERIC_VALUES',
  name: 'Cells in numeric columns that could not be read as numbers',
  description:
    'Cells in columns that should hold numbers are blank or unparseable. They are treated as unknown and excluded from the totals — never read as zero — so any figure from the affected columns is built on fewer rows than the file appears to contain.',
  category: 'data_quality',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: [],
  requiredColumns: [],
  minimumData: [],
  thresholds: [
    {
      key: 'validatedNumericFields',
      kind: 'mathematical',
      describes:
        'A cell in a numeric column that does not parse as a number is not a number. WHICH columns are checked is configuration; that an unparseable cell is unusable is a definition, and there is no cutoff between "a bit unreadable" and "unreadable".',
    },
  ],
  severity: 'medium',
  confidenceRule: 'High. The cells either parsed or they did not, and the count is exact.',
  scope: 'account',
  metric: null,
  recommendationCode: 'REC_RE_EXPORT_CLEAN_REPORT',
  version: 1,
  evaluate: ({ report, thresholds, hasColumn, vocabulary }) => {
    const fields = thresholds.validatedNumericFields.filter((field) => hasColumn(field as ReportColumn));
    const affected = new Set<string>();
    const byField: { field: NumericField; label: string; count: number }[] = [];
    for (const field of fields) {
      let count = 0;
      for (const row of report.rows) {
        if (row[field] === null) {
          count += 1;
          affected.add(row.name);
        }
      }
      if (count > 0) byField.push({ field, label: vocabulary.fieldLabels[field], count });
    }
    if (byField.length === 0) return [];
    const total = byField.reduce((sum, entry) => sum + entry.count, 0);
    return [
      finding(invalidNumericValues, {
        vocabulary,
        title: `${total} cell${total === 1 ? '' : 's'} in a numeric column could not be read as a number`,
        explanation: `The export contains ${total} cell${total === 1 ? '' : 's'} in columns that should hold numbers (${byField.map((entry) => `${entry.label}: ${entry.count}`).join(', ')}) that are blank or could not be parsed. Those cells are treated as unknown and excluded from the totals, so any figure derived from the affected columns is calculated on fewer rows than the file appears to contain.`,
        affectedCampaigns: [...affected],
        observedValue: total,
        comparisonValue: report.rows.length * fields.length,
        comparisonBasis: 'numeric cells checked in this export',
        sample: { observed: total, floor: 1 },
        evidence: byField.map((entry) => ({
          label: `Unreadable ${entry.label} cells`,
          value: String(entry.count),
        })),
        limitations: [
          'A blank cell and a malformed cell look the same once parsed, so we cannot say which of the two happened.',
          'Excluding the cell is safer than treating it as zero, but it means the totals understate any campaign whose values were unreadable.',
        ],
      }),
    ];
  },
};

const negativeValues: DetectionRule = {
  ruleId: 'DET-NEGATIVE-VALUES@1',
  code: 'NEGATIVE_VALUES',
  name: 'Negative values in a count or cost column',
  description:
    'Impressions, clicks or cost hold a value below zero. Those columns count things, so a negative is not a low number but a broken cell, and every total and rate that includes the row is wrong until the file is corrected.',
  category: 'data_quality',
  platforms: EVERY_PLATFORM,
  campaignTypes: null,
  industries: null,
  requiredMetrics: [],
  requiredColumns: [],
  minimumData: [],
  thresholds: [
    {
      key: 'negativeValueFields',
      kind: 'hard_constraint',
      describes:
        'Impressions, clicks and cost cannot be below zero. WHICH fields are checked is configuration; that a count cannot be negative is not.',
    },
    {
      key: 'negativeValueEvidenceLimit',
      kind: 'internal_heuristic',
      describes:
        'How many individual negative cells are listed before the list is cut. PRESENTATIONAL: it changes how much of the problem is shown, never whether the finding fires or what it claims. Chosen by us.',
    },
  ],
  severity: 'high',
  confidenceRule:
    'High, always. A negative count violates a hard constraint, which is true at one offending cell as much as at five hundred.',
  scope: 'account',
  metric: null,
  recommendationCode: 'REC_VERIFY_NEGATIVE_VALUES',
  version: 1,
  evaluate: ({ report, thresholds, vocabulary }) => {
    const offences: { name: string; label: string; value: number }[] = [];
    for (const row of report.rows) {
      for (const field of thresholds.negativeValueFields) {
        const value = row[field];
        if (value !== null && value < 0) {
          offences.push({ name: row.name, label: vocabulary.fieldLabels[field], value });
        }
      }
    }
    if (offences.length === 0) return [];
    const names = [...new Set(offences.map((offence) => offence.name))];
    const checked = thresholds.negativeValueFields.map((field) => vocabulary.fieldLabels[field]);
    const checkedList =
      checked.length <= 1
        ? (checked[0] ?? 'these figures')
        : `${checked.slice(0, -1).join(', ')} and ${checked[checked.length - 1]}`;
    const shown = offences.slice(0, thresholds.negativeValueEvidenceLimit);
    const evidence: Evidence[] = shown.map((offence) => ({
      label: `${offence.name} — ${offence.label}`,
      value: fmtNum(offence.value),
    }));
    // The cap keeps a broken 500-row export from printing 500 evidence rows,
    // but a truncated list that does not say it is truncated understates the
    // damage, so the remainder is counted here.
    if (offences.length > shown.length) {
      evidence.push({
        label: 'Further negative cells',
        value: `${offences.length - shown.length} more are not listed individually.`,
      });
    }
    return [
      finding(negativeValues, {
        vocabulary,
        title: `Negative values in ${names.length} campaign${names.length === 1 ? '' : 's'}`,
        explanation: `${checkedList[0]!.toUpperCase()}${checkedList.slice(1)} cannot be negative, but this export contains ${offences.length} negative value${offences.length === 1 ? '' : 's'}. This usually comes from a refund, a credit, an invalid-traffic adjustment or a corrupted export. Every total and rate that includes these rows is wrong until the file is corrected.`,
        affectedCampaigns: names,
        observedValue: offences.length,
        comparisonValue: 0,
        comparisonBasis: 'the lowest value a count or cost column can hold',
        sample: { observed: offences.length, floor: 1 },
        evidence,
        limitations: [
          'The export does not explain the adjustment behind a negative figure, so we cannot tell a legitimate credit from a broken file.',
          'All findings that depend on the affected campaigns should be treated as provisional until the export is re-run.',
        ],
      }),
    ];
  },
};

/**
 * THE registry. Every rule, in report order, each one independently runnable
 * and each one carrying its own metadata.
 */
export const DETECTION_RULE_REGISTRY: DetectionRule[] = [
  missingConversionTracking,
  missingConversionValue,
  negativeValues,
  clicksNoImpressions,
  spendNoConversions,
  spendConcentration,
  lowCtrVsAccount,
  lowConversionRateVsAccount,
  highCpaVsAccount,
  impressionsNoClicks,
  highCpcVsAccount,
  zeroImpressions,
  duplicateCampaignRows,
  invalidNumericValues,
];

/**
 * The original name, kept because callers and tests import it. Same array, not
 * a copy: two arrays would be two places a rule could be forgotten.
 */
export const DETECTION_RULES: DetectionRule[] = DETECTION_RULE_REGISTRY;

/** Registry lookup by display code. */
export const DETECTION_RULE_BY_CODE: Record<DetectionCode, DetectionRule> = Object.fromEntries(
  DETECTION_RULE_REGISTRY.map((rule) => [rule.code, rule]),
) as Record<DetectionCode, DetectionRule>;

/* ---------------------------------------------------------------- *
 * Derived publications
 * ----------------------------------------------------------------
 * Both maps below were hand-written tables until the registry existed. They
 * keep their names and their shapes — other files and tests import them — but
 * they are now computed, so a rule cannot be added to the engine without
 * appearing in them, and neither can say something the rule does not.
 * ---------------------------------------------------------------- */

/**
 * Which metric from the shared contract vocabulary each rule is about, so the
 * report layer can line findings up with benchmark comparisons. `null` means
 * the rule is about data quality, not a metric.
 */
export const DETECTION_RULE_METRICS: Record<DetectionCode, MetricKey | null> = Object.fromEntries(
  DETECTION_RULE_REGISTRY.map((rule) => [rule.code, rule.metric]),
) as Record<DetectionCode, MetricKey | null>;

/**
 * Recommendation codes each finding points at. The recommendation bodies are
 * owned by `recommendations.ts`; these are the `REC_*` codes it publishes.
 *
 * This map is asserted against `RECOMMENDATION_LIBRARY` in the tests, in both
 * directions. Nothing stops the two FILES drifting apart at runtime, so the
 * drift has to be caught at build time or it is caught by a user — but the
 * drift that used to be possible WITHIN this file, between the table and the
 * rule, no longer is.
 */
export const DETECTION_RECOMMENDATION_CODES: Record<DetectionCode, string[]> = Object.fromEntries(
  DETECTION_RULE_REGISTRY.map((rule) => [rule.code, [rule.recommendationCode]]),
) as Record<DetectionCode, string[]>;

/**
 * How many of the engine's thresholds are of each kind.
 *
 * Published rather than kept private because it is the honest summary of what
 * this engine is: a tally where `internal_heuristic` leads by a distance, and
 * `published_benchmark` is zero, is a truthful description of a detector that
 * compares an account with itself using numbers we chose. If that tally ever
 * shifts, it should shift because the engine changed, which is why the tests
 * assert it rather than merely printing it.
 */
export const DETECTION_THRESHOLD_KIND_COUNTS: Record<ThresholdKind, number> =
  DETECTION_RULE_REGISTRY.reduce(
    (counts, rule) => {
      for (const threshold of rule.thresholds) counts[threshold.kind] += 1;
      return counts;
    },
    {
      hard_constraint: 0,
      mathematical: 0,
      statistical: 0,
      internal_heuristic: 0,
      published_benchmark: 0,
    } as Record<ThresholdKind, number>,
  );

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 };

/* ---------------------------------------------------------------- *
 * Suppression — one cause, one finding
 * ----------------------------------------------------------------
 * Several rules are arithmetically guaranteed to fire together. A campaign
 * with zero clicks has a CTR of zero, which is below any cutoff; a campaign
 * with zero conversions has a conversion rate of zero, likewise. Reporting
 * both reads as two problems and is one, and it pushes the cause down the page
 * underneath its own symptom.
 *
 * The table is data, exported and tested, because an implicit rule about which
 * finding wins is a rule nobody can check.
 * ---------------------------------------------------------------- */

export type SuppressionRule = {
  /** The finding that explains the other one. */
  cause: DetectionCode;
  /** The finding that is merely the arithmetic consequence, and is dropped. */
  symptom: DetectionCode;
  /**
   * `same_campaign` suppresses only where both findings name the same
   * campaign. `account` suppresses wherever the cause fired at all, because
   * the cause undermines a figure computed from the whole file.
   */
  scope: 'same_campaign' | 'account';
  reason: string;
};

export const DETECTION_SUPPRESSIONS: readonly SuppressionRule[] = [
  {
    cause: 'IMPRESSIONS_NO_CLICKS',
    symptom: 'LOW_CTR_VS_ACCOUNT',
    scope: 'same_campaign',
    reason:
      'Zero clicks makes the click-through rate zero, which is below any cutoff. The low rate is the arithmetic of the zero, not a second observation.',
  },
  {
    cause: 'IMPRESSIONS_NO_CLICKS',
    symptom: 'SPEND_NO_CONVERSIONS',
    scope: 'same_campaign',
    reason:
      'A campaign that received no clicks cannot have recorded a click-driven conversion. The missing conversions follow from the missing clicks.',
  },
  {
    cause: 'SPEND_NO_CONVERSIONS',
    symptom: 'LOW_CONVERSION_RATE_VS_ACCOUNT',
    scope: 'same_campaign',
    reason:
      'Zero conversions makes the conversion rate zero, which is below any cutoff. Reporting both states the same zero twice.',
  },
  {
    cause: 'NEGATIVE_VALUES',
    symptom: 'SPEND_CONCENTRATION',
    scope: 'account',
    reason:
      'A negative cost deflates the account total that every share is taken of. Quoting a share of that total as fact, in the same report that says the total is unreliable, contradicts itself.',
  },
];

/* ---------------------------------------------------------------- *
 * Root-cause grouping — one problem, one heading, no lost numbers
 * ----------------------------------------------------------------
 * Suppression (above) drops a finding that is the strict ARITHMETIC
 * consequence of another: zero clicks makes a click-through rate of zero, and
 * there is no second observation in the second sentence. Grouping is the
 * softer case — several findings that are each true, each independently
 * measured, and that a reader experiences as one problem described three
 * times. On a real account one campaign filed a low conversion rate, a high
 * cost per conversion and a high cost per click: three facets of "this
 * campaign's clicks are not turning into conversions at the price the rest of
 * the account pays", under three headings, with three recommendations.
 *
 * Two things this must not become:
 *
 *   1. A TIDIER REPORT THAT KNOWS LESS. Whatever is absorbed keeps its
 *      numbers. They move onto the surviving finding as a `SupportingSignal`
 *      carrying the metric, both values, the comparison basis and the whole
 *      evidence list. Nothing is summarised away, and `supersedes` still
 *      records the ids, so the two accounts of what happened agree.
 *
 *   2. A GROUPING OF WHATEVER SHARES A CAMPAIGN NAME. A low click-through rate
 *      is an ENGAGEMENT problem — not enough people click the ad — and a low
 *      conversion rate is about the ones who did. Folding the first into the
 *      second would point a reader at the landing page for an ad nobody
 *      clicked. It stays its own finding, and `excludes` below says so as
 *      data rather than as an omission a reader has to notice.
 * ---------------------------------------------------------------- */

export type FindingGroupRule = {
  /** What the grouped findings are facets of. */
  theme: string;
  /**
   * The categories whose findings belong to it. More than one on purpose:
   * cost per conversion is cost per click divided by conversion rate, and
   * those three sit under two different `FindingCategory` values while
   * describing one thing.
   */
  categories: readonly FindingCategory[];
  /**
   * Which code leads when several are present, best first. Severity decides
   * ahead of this; the order settles a tie, so the headline is the same
   * finding every time rather than whichever rule happened to run first.
   */
  leads: readonly DetectionCode[];
  reason: string;
  /** Categories that could plausibly have been swept in, and the reason not to. */
  excludes: readonly { category: FindingCategory; because: string }[];
};

export const DETECTION_FINDING_GROUPS: readonly FindingGroupRule[] = [
  {
    theme: 'conversion efficiency',
    categories: ['conversion_performance', 'performance_efficiency'],
    leads: [
      'SPEND_NO_CONVERSIONS',
      'LOW_CONVERSION_RATE_VS_ACCOUNT',
      'HIGH_CPA_VS_ACCOUNT',
      'HIGH_CPC_VS_ACCOUNT',
    ],
    reason:
      'Cost per conversion is cost per click divided by conversion rate. A campaign that fires two or three of these has one problem — its clicks are not becoming conversions at the price the rest of the account pays — and the quieter facets are the arithmetic of the loud one. They are not suppressed, because each is separately measured and separately true; they are moved underneath it.',
    excludes: [
      {
        category: 'engagement_traffic',
        because:
          'A low click-through rate is a problem with the ad, not with what happens after the click. Folding it in here would point a reader at the landing page for an ad nobody clicked.',
      },
      {
        category: 'budget_allocation',
        because:
          "How much of the account one campaign takes is a statement about exposure. It stays true whether or not that campaign converts, and it survives the campaign's conversion rate being fixed.",
      },
      {
        category: 'data_quality',
        because:
          'A broken figure is not a facet of a performance problem. It is a reason to distrust the performance figures, which is the opposite of a supporting signal.',
      },
      {
        category: 'tracking_coverage',
        because:
          'A missing column is an account-wide gap in what can be measured, not something one campaign is doing.',
      },
    ],
  },
];

/* ---------------------------------------------------------------- *
 * Normalization — an explicit stage, not a side effect
 * ----------------------------------------------------------------
 * Suppression used to happen inside `detectFindings` and nowhere else, which
 * meant the only way to reason about it was to run a whole report and look at
 * what came out. It is now a named stage with its own entry point, so it can
 * be tested on a hand-built list of findings and argued with on its own terms.
 *
 * Three things happen here, in order:
 *
 *   1. SUPPRESSION. A finding that is the strict arithmetic consequence of
 *      another finding in the set is dropped. `DETECTION_SUPPRESSIONS` says
 *      which, and why, as data.
 *
 *   2. GROUPING. Findings that remain, are about the same campaign, measured
 *      against the same thing, and are facets of one problem per
 *      `DETECTION_FINDING_GROUPS`, are gathered under the one that leads.
 *
 *   3. ACCOUNTING. Everything absorbed by either stage keeps its id in
 *      `supersedes` AND its numbers in `supportingSignals`. The second half of
 *      that is new: suppression used to keep the id and discard the evidence,
 *      so a reader who wondered what the dropped finding had actually measured
 *      had no way to find out. A report may say less; it may not know less.
 *
 * The stage is IDEMPOTENT, and that is an invariant rather than an accident:
 * both records are MERGED with whatever a previous pass wrote instead of being
 * recomputed from scratch, so a second pass over normalized output cannot
 * quietly erase the first pass's grouping. It also reaches a fixed point in
 * ONE pass — grouping runs on the suppression survivors, and a leader never
 * becomes a member of another group, so there is nothing a third stage would
 * find. The tests assert both.
 * ---------------------------------------------------------------- */

/**
 * A finding that has been through normalization.
 *
 * The three fields are OPTIONAL on `Finding`, because a finding that has not
 * been normalized has not absorbed anything and should not claim an empty
 * record it never earned. Here they are required: once the stage has run, "it
 * absorbed nothing" is an answer, and an answer belongs in the field rather
 * than in its absence.
 */
export type NormalizedFinding = Finding & {
  /**
   * The `ruleId`s of the findings this one absorbed, deduplicated and sorted.
   *
   * `ruleId` and not `code` because the point of the record is traceability,
   * and the id carries the rule version. Suppression at `same_campaign` scope
   * and grouping both only ever absorb a finding about the same campaign, so
   * the id is not ambiguous about which finding it refers to.
   */
  supersedes: string[];
  /** Primary when it absorbed something, secondary when it stands alone. */
  role: FindingRole;
  /** The numbers behind everything it absorbed, intact. */
  supportingSignals: SupportingSignal[];
};

type SuppressionOutcome = {
  finding: Finding;
  suppressed: boolean;
  /** The findings that explain this one away. Empty unless `suppressed`. */
  causes: Finding[];
};

/**
 * Decide, for every finding, whether another finding in the set explains it.
 *
 * Decided against the findings that FIRED, not the ones that survive, so a
 * chain resolves in one pass: when IMPRESSIONS_NO_CLICKS suppresses
 * SPEND_NO_CONVERSIONS, the conversion-rate finding that SPEND_NO_CONVERSIONS
 * explains still goes with it rather than being orphaned back into the report.
 */
function decideSuppressions(findings: readonly Finding[]): SuppressionOutcome[] {
  const firedByCode = new Map<string, Finding[]>();
  const firedByCampaign = new Map<string, Set<string>>();
  for (const found of findings) {
    const sameCode = firedByCode.get(found.code) ?? [];
    sameCode.push(found);
    firedByCode.set(found.code, sameCode);
    for (const name of found.affectedCampaigns) {
      const codes = firedByCampaign.get(name) ?? new Set<string>();
      codes.add(found.code);
      firedByCampaign.set(name, codes);
    }
  }

  return findings.map((found) => {
    let suppressed = false;
    const causes: Finding[] = [];
    for (const rule of DETECTION_SUPPRESSIONS) {
      if (rule.symptom !== found.code) continue;
      const fired = firedByCode.get(rule.cause) ?? [];
      if (rule.scope === 'account') {
        if (fired.length > 0) {
          suppressed = true;
          causes.push(...fired);
        }
        continue;
      }
      // Only suppress when the cause covers every campaign this finding names.
      if (
        found.affectedCampaigns.length > 0 &&
        found.affectedCampaigns.every((name) => firedByCampaign.get(name)?.has(rule.cause))
      ) {
        suppressed = true;
        causes.push(
          ...fired.filter((cause) =>
            found.affectedCampaigns.some((name) => cause.affectedCampaigns.includes(name)),
          ),
        );
      }
    }
    return { finding: found, suppressed, causes };
  });
}

/**
 * Drop findings that are strict consequences of another finding in the set.
 *
 * The suppression half of normalization on its own, with no grouping attached.
 * Kept as its own export because callers and tests already use it, and because
 * "which findings survive suppression" is worth being able to ask without also
 * asking what they absorbed. Normalization is a REFINEMENT of this: everything
 * this drops, `normalizeFindings` drops too, and grouping then moves a few
 * more findings underneath their lead.
 */
export function applySuppressions(findings: Finding[]): Finding[] {
  return decideSuppressions(findings)
    .filter((outcome) => !outcome.suppressed)
    .map((outcome) => outcome.finding);
}

/**
 * A finding, reduced to the numbers it contributed.
 *
 * Everything a reader could need to check the claim survives: the metric, both
 * sides of the comparison, what the comparison was against, and the full
 * evidence list. The rule id travels too, so an absorbed signal is as
 * traceable as the finding it was.
 */
function supportingSignalFor(found: Finding): SupportingSignal {
  return {
    ruleId: found.ruleId,
    code: found.code,
    metric: found.metric,
    observedValue: found.observedValue,
    comparisonValue: found.comparisonValue,
    comparisonBasis: found.comparisonBasis,
    summary: found.title,
    evidence: found.evidence,
  };
}

/**
 * Identity of a signal, for merging across passes.
 *
 * Rule id AND summary: an account-scope suppression can absorb two findings
 * from one rule about different campaigns, and keying on the rule alone would
 * silently keep one of them.
 */
function signalKey(signal: SupportingSignal): string {
  return `${signal.ruleId}\u0000${signal.summary}`;
}

/**
 * Fold what a finding absorbed into it: ids into `supersedes`, numbers into
 * `supportingSignals`, and the role that follows from having absorbed anything.
 *
 * MERGED, never replaced. A second pass has nothing left to absorb, and
 * recomputing would wipe what the first pass recorded. This is the function
 * that makes the whole stage idempotent, which is why there is exactly one of
 * it and both stages go through it.
 */
function carryAbsorbed(found: Finding, swallowed: readonly Finding[]): NormalizedFinding {
  const supersedes = [
    ...new Set([
      ...(found.supersedes ?? []),
      // A finding absorbed while already carrying its own record brings that
      // record with it, or the chain loses its tail.
      ...swallowed.flatMap((other) => [other.ruleId, ...(other.supersedes ?? [])]),
    ]),
  ].sort();

  const signals = new Map<string, SupportingSignal>();
  for (const signal of found.supportingSignals ?? []) signals.set(signalKey(signal), signal);
  for (const other of swallowed) {
    for (const signal of other.supportingSignals ?? []) signals.set(signalKey(signal), signal);
    const own = supportingSignalFor(other);
    signals.set(signalKey(own), own);
  }
  const supportingSignals = [...signals.values()];

  return {
    ...found,
    supersedes,
    supportingSignals,
    /**
     * `primary` is earned, not assigned by severity: it means this finding
     * speaks for others. A finding that absorbed nothing is `secondary` —
     * which is not "lesser" but "independent", and a reader who sees three
     * secondaries should read three separate problems.
     */
    role: supersedes.length > 0 || supportingSignals.length > 0 ? 'primary' : 'secondary',
  };
}

/** The group a category belongs to, or `undefined` where none claims it. */
function groupFor(category: FindingCategory): FindingGroupRule | undefined {
  return DETECTION_FINDING_GROUPS.find((group) => group.categories.includes(category));
}

/**
 * What makes two findings facets of ONE problem rather than two.
 *
 * Three conditions, all required, and each one is a mistake the spec names:
 *
 *   - ONE campaign, and the same one. A finding naming several campaigns — or
 *     the whole file — has no single subject to be a facet of, and grouping
 *     across campaigns would merge problems that share nothing but a theme.
 *   - The same COMPARISON BASIS, and not a null one. Two figures measured
 *     against different references are not two views of one measurement, and
 *     a finding that compared against nothing cannot be shown to agree with
 *     one that did.
 *   - A category the group claims. `FindingCategory` is the relatedness
 *     signal; `DETECTION_FINDING_GROUPS` is where it is interpreted.
 *
 * `null` means "groups with nothing", which is the safe answer and the one
 * most findings get.
 */
function groupKeyFor(found: Finding): string | null {
  if (found.affectedCampaigns.length !== 1) return null;
  if (found.comparisonBasis === null) return null;
  const group = groupFor(found.category);
  if (group === undefined) return null;
  return [group.theme, found.affectedCampaigns[0], found.comparisonBasis].join('\u0000');
}

/**
 * Gather each group under the finding that leads it.
 *
 * Severity first — the loudest true thing is the headline — then the group's
 * declared order to settle a tie, then input order so the result is stable for
 * unchanged input.
 */
function applyGrouping(survivors: readonly NormalizedFinding[]): NormalizedFinding[] {
  const members = new Map<string, number[]>();
  survivors.forEach((found, index) => {
    const key = groupKeyFor(found);
    if (key === null) return;
    members.set(key, [...(members.get(key) ?? []), index]);
  });

  const absorbedAt = new Set<number>();
  const swallowedBy = new Map<number, NormalizedFinding[]>();
  for (const indices of members.values()) {
    // One finding is not a group. It keeps whatever it already carried.
    if (indices.length < 2) continue;
    const group = groupFor((survivors[indices[0] as number] as NormalizedFinding).category);
    const leadRank = (index: number): number => {
      const position = group?.leads.indexOf(survivors[index]!.code as DetectionCode) ?? -1;
      return position === -1 ? (group?.leads.length ?? 0) : position;
    };
    const ordered = [...indices].sort((a, b) => {
      const bySeverity = SEVERITY_ORDER[survivors[a]!.severity] - SEVERITY_ORDER[survivors[b]!.severity];
      if (bySeverity !== 0) return bySeverity;
      const byLead = leadRank(a) - leadRank(b);
      return byLead !== 0 ? byLead : a - b;
    });
    const [lead, ...rest] = ordered as number[];
    swallowedBy.set(lead as number, rest.map((index) => survivors[index] as NormalizedFinding));
    for (const index of rest) absorbedAt.add(index);
  }

  return survivors
    .map((found, index) =>
      absorbedAt.has(index) ? null : carryAbsorbed(found, swallowedBy.get(index) ?? []),
    )
    .filter((found): found is NormalizedFinding => found !== null);
}

/**
 * Suppression, grouping and accounting, as one callable stage.
 *
 * Callable independently of `detectFindings` on any list of findings, so the
 * behaviour can be exercised without building a CSV to provoke it.
 *
 * Input order is preserved; severity ordering is the report's business, not
 * normalization's.
 */
export function normalizeFindings(findings: readonly Finding[]): NormalizedFinding[] {
  const outcomes = decideSuppressions(findings);
  const outcomeOf = new Map<Finding, SuppressionOutcome>();
  for (const outcome of outcomes) outcomeOf.set(outcome.finding, outcome);

  /**
   * Walk up the cause chain until a finding that actually survives is reached.
   *
   * Without this, a finding suppressed by a cause that was itself suppressed
   * would be absorbed by something the reader never sees, which is the same as
   * not being accounted for at all. `seen` guards against a cycle in the
   * suppression table — there is none today, and a future one should produce a
   * missing attribution rather than a hung request.
   */
  function survivingRoots(outcome: SuppressionOutcome, seen: Set<Finding>): Finding[] {
    const roots: Finding[] = [];
    for (const cause of outcome.causes) {
      if (seen.has(cause)) continue;
      seen.add(cause);
      const causeOutcome = outcomeOf.get(cause);
      if (causeOutcome === undefined || !causeOutcome.suppressed) {
        roots.push(cause);
        continue;
      }
      roots.push(...survivingRoots(causeOutcome, seen));
    }
    return roots;
  }

  const absorbed = new Map<Finding, Finding[]>();
  for (const outcome of outcomes) {
    if (!outcome.suppressed) continue;
    for (const root of survivingRoots(outcome, new Set<Finding>([outcome.finding]))) {
      const recorded = absorbed.get(root) ?? [];
      recorded.push(outcome.finding);
      absorbed.set(root, recorded);
    }
  }

  const survivors = outcomes
    .filter((outcome) => !outcome.suppressed)
    .map((outcome) => carryAbsorbed(outcome.finding, absorbed.get(outcome.finding) ?? []));

  return applyGrouping(survivors);
}

/* ---------------------------------------------------------------- *
 * Entry points
 * ---------------------------------------------------------------- */

/** Columns whose usefulness depends on having at least one readable value. */
const NUMERIC_COLUMNS: readonly ReportColumn[] = [
  'impressions',
  'clicks',
  'cost',
  'conversions',
  'conversionValue',
  'reach',
];

export function buildDetectionInput(report: ParsedReport, context: DetectionContext): DetectionInput {
  const platform = context.platform;
  const thresholds: DetectionThresholds = {
    ...DETECTION_THRESHOLDS,
    ...PLATFORM_THRESHOLD_OVERRIDES[platform],
    ...(context.thresholds ?? {}),
  };

  const campaigns = campaignStats(report);

  /**
   * One rest-of-account summary per campaign, built once. Recomputing it
   * inside each rule's filter would be O(rules x campaigns^2) over the same
   * rows, and more importantly would give two rules two chances to disagree.
   */
  const rest = new Map<string, CampaignStats>();
  if (campaigns.length > 1) {
    campaigns.forEach((campaign, index) => {
      const others = campaigns.filter((_candidate, position) => position !== index);
      rest.set(campaign.name, {
        name: `All campaigns except ${campaign.name}`,
        rowCount: others.reduce((total, other) => total + other.rowCount, 0),
        ...summarizeExcluding(campaigns, index),
      });
    });
  }

  return {
    report,
    campaigns,
    account: accountStats(report),
    restOfAccount: (campaignName: string) => rest.get(campaignName) ?? null,
    thresholds,
    platform,
    vocabulary: PLATFORM_VOCABULARY[platform],
    currency: context.currency ?? null,
    /**
     * Present AND readable.
     *
     * A header with nothing under it is not conversion data. Testing only for
     * the header made three layers of one report disagree about the same
     * export: the limitations said no conversions column was found, a warning
     * said conversions were present but values were not, and
     * MISSING_CONVERSION_TRACKING — the one finding that fits an empty
     * tracking column — did not fire at all.
     */
    hasColumn: (column: ReportColumn) =>
      report.columns[column] !== undefined &&
      (!NUMERIC_COLUMNS.includes(column) ||
        report.rows.some((row) => (row as Record<string, unknown>)[column] !== null)),
  };
}

/**
 * Run every detection rule, normalize, and return the findings, highest
 * severity first. Rule order within a severity is the order of the registry.
 *
 * Normalization is applied here and not in `runRule`: it is a statement about
 * a whole report, and a single rule run in isolation has nothing to be a
 * symptom of.
 */
export function detectFindings(report: ParsedReport, context: DetectionContext): NormalizedFinding[] {
  const input = buildDetectionInput(report, context);
  const findings: Finding[] = [];
  for (const rule of DETECTION_RULE_REGISTRY) {
    findings.push(...rule.evaluate(input));
  }
  return normalizeFindings(findings)
    .map((found, index) => ({ found, index }))
    .sort((a, b) => {
      const bySeverity = SEVERITY_ORDER[a.found.severity] - SEVERITY_ORDER[b.found.severity];
      return bySeverity !== 0 ? bySeverity : a.index - b.index;
    })
    .map((entry) => entry.found);
}

/** Run one rule on its own. Used by tests and by any caller tuning a threshold. */
export function runRule(code: DetectionCode, report: ParsedReport, context: DetectionContext): Finding[] {
  const rule = DETECTION_RULE_REGISTRY.find((candidate) => candidate.code === code);
  if (!rule) throw new Error(`Unknown detection rule: ${code}`);
  return rule.evaluate(buildDetectionInput(report, context));
}

/**
 * Version of the detection rule set as a whole.
 *
 * MAJOR — a report for unchanged input can come out different. A rule added or
 *   removed, a threshold or severity moved, a suppression added or dropped, or
 *   the normalization stage changing which findings survive.
 * MINOR — the findings are the same but a report can SAY something new about
 *   them: a new field populated on every finding, a new piece of registry
 *   metadata, a threshold reclassified to a different `ThresholdKind`.
 * PATCH — wording, comments and refactoring that no consumer can observe.
 *
 * Each rule also carries its own `version`, which moves when THAT rule
 * changes; this one moves when the set does. A rule's `@n` suffix and its
 * `version` must agree, and the tests check it.
 *
 * 2.0.0 — the registry. Rule metadata consolidated into
 *   `DETECTION_RULE_REGISTRY`; `DETECTION_RULE_METRICS` and
 *   `DETECTION_RECOMMENDATION_CODES` derived from it rather than hand-kept.
 *   Every finding now carries `ruleId`, `category`, `confidence`, `metric`,
 *   `observedValue`, `comparisonValue`, `comparisonBasis` and `thresholdKind`.
 *   Suppression became the explicit `normalizeFindings` stage and findings
 *   record what they absorbed in `supersedes`. No rule's firing behaviour
 *   changed — the major bump is for the shape of what comes out, which is a
 *   difference a consumer can observe for unchanged input.
 *
 * 3.0.0 — confidence split into evidence, benchmark and cause, each with its
 *   reason, on `Finding.confidenceBasis`; `Finding.confidence` keeps its name
 *   and now means evidence strength alone, which RAISES it for every exact
 *   calculation on a healthy sample that a heuristic cutoff used to drag down.
 *   Normalization gained root-cause grouping: findings that are facets of one
 *   conversion-efficiency problem on one campaign are gathered under the one
 *   that leads, so a report can emit fewer findings for unchanged input.
 *   Nothing absorbed by either stage loses its numbers — they move to
 *   `supportingSignals` — and every surviving finding now carries a `role`.
 *   No rule's firing behaviour changed; what changed is which findings are
 *   presented separately and what each one claims about its own certainty.
 */
export const RULE_REGISTRY_VERSION = '3.0.0';
