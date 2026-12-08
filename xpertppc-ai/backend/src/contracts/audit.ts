/**
 * ORCHESTRATOR-OWNED. The shared vocabulary of the audit product.
 *
 * Agents import from here and never redeclare. The rule that shapes every type
 * below: a value we do not have is `null`, never 0, and never a substitute
 * borrowed from another market, platform or industry.
 */

/* ---------------------------------------------------------------- *
 * Vocabulary — RE-EXPORTED, not redeclared
 * ----------------------------------------------------------------
 * Markets, platforms, campaign types and metric definitions live in
 * `src/config`. They used to be declared here as well, which meant two
 * literal lists had to be kept in step by hand and nothing checked that they
 * were. Everything below is a re-export so there is exactly one definition of
 * each, and a change to the registry cannot leave this file behind.
 * ---------------------------------------------------------------- */

export {
  MARKETS,
  PLATFORMS,
  CAMPAIGN_TYPES,
  METRICS,
  MONEY_METRICS,
  METRIC_DIRECTION,
} from '../config';
export type { Market, Platform, CampaignType, MetricKey } from '../config';

import type { CampaignType, Market, Platform, MetricKey } from '../config';

/* ---------------------------------------------------------------- *
 * Benchmarks
 * ---------------------------------------------------------------- */

/**
 * `verified` — traceable to a named source with a stated methodology and sample.
 * `indicative` — real but weaker: small sample, vague method, or a secondary
 *   report. Shown with a warning and EXCLUDED from the formal grade.
 * `insufficient` — we looked and could not substantiate a number. It stays
 *   unavailable; nothing is invented to fill the hole.
 */
export const BENCHMARK_CONFIDENCE = ['verified', 'indicative', 'insufficient'] as const;
export type BenchmarkConfidence = (typeof BENCHMARK_CONFIDENCE)[number];

export type BenchmarkSource = {
  id: string;
  name: string;
  url: string;
  /** When the source published. */
  publishedAt: string;
  /** What window the data itself covers — not the same as publication. */
  collectionPeriod: string;
  /** e.g. "median of 13,474 US search campaigns". Vague method ⇒ indicative. */
  methodology: string;
  /** Independent advertisers or campaigns, as the source states it. */
  sampleSize: number | null;
  market: Market;
  platform: Platform;
  confidence: BenchmarkConfidence;
  notes?: string;
};

export type BenchmarkRecord = {
  market: Market;
  platform: Platform;
  /** Slug from the industry taxonomy. */
  industry: string;
  campaignType: CampaignType | null;
  metric: MetricKey;
  value: number;
  /** Required for money metrics (cpc, cpm, cpa); null for ratios. */
  currency: string | null;
  sourceId: string;
  confidence: BenchmarkConfidence;
  datasetVersion: string;
};

/** How closely a benchmark matched. Shown to the user, never hidden. */
export const MATCH_PRECISION = [
  'exact',             // market + platform + industry + campaignType + metric
  'industry',          // market + platform + industry + metric
  'campaign_type',     // market + platform + campaignType + metric
  'platform_market',   // market + platform + metric
  'unavailable',
] as const;
export type MatchPrecision = (typeof MATCH_PRECISION)[number];

export type BenchmarkComparison =
  | {
      available: true;
      metric: MetricKey;
      actual: number;
      benchmark: number;
      /** Signed % difference from the benchmark. */
      differencePct: number;
      /** Direction-aware: a low CPC is `better`, a low CTR is `worse`. */
      assessment: 'better' | 'worse' | 'in_line';
      precision: MatchPrecision;
      /**
       * The industry the matched RECORD describes — not necessarily the one
       * that was asked for. A report that shows a benchmark without this can
       * print a cross-industry figure under an industry heading, which is
       * exactly what used to happen for Automotive.
       */
      matchedIndustry: string;
      /** Campaign type of that record. Null means not campaign-specific. */
      matchedCampaignType: CampaignType | null;
      source: BenchmarkSource;
      currency: string | null;
      datasetVersion: string;
    }
  | {
      available: false;
      metric: MetricKey;
      actual: number | null;
      /** Why there is no comparison — never a silent blank. */
      reason:
        | 'no_benchmark_for_market'
        | 'no_benchmark_for_industry'
        | 'no_benchmark_for_metric'
        | 'metric_unavailable'
        /** The export never said what currency its cost figures are in. */
        | 'currency_unknown'
        /** Account and benchmark are in different currencies, and we do not convert. */
        | 'currency_mismatch';
      /**
       * Which specific rule produced `reason`, when the reason alone is too
       * coarse to explain to a user. See UNAVAILABLE_DETAILS in
       * benchmarks/comparison.ts.
       */
      detail?: 'subcategory_required' | 'industry_relaxation_refused' | 'benchmark_currency_missing';
    };

/* ---------------------------------------------------------------- *
 * Findings and recommendations
 * ---------------------------------------------------------------- */

export const SEVERITIES = ['high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

export type Evidence = {
  label: string;
  value: string;
};

/**
 * What kind of problem a finding describes. Used to group root causes and to
 * stop one underlying issue being reported under several headings.
 */
export const FINDING_CATEGORIES = [
  'performance_efficiency',
  'budget_allocation',
  'engagement_traffic',
  'conversion_performance',
  'data_quality',
  'tracking_coverage',
] as const;
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

/**
 * How much weight the evidence carries.
 *
 * Deliberately three coarse levels, not a percentage. A number would imply a
 * calibration we have not done, and a heuristic threshold cannot earn 87%.
 */
export const CONFIDENCE_LEVELS = ['high', 'medium', 'low'] as const;
export type Confidence = (typeof CONFIDENCE_LEVELS)[number];

/**
 * What KIND of number a threshold is. These must never be confused: a
 * mathematical identity, a published median and a number someone picked
 * because it felt right are three different claims about the world.
 */
export const THRESHOLD_KINDS = [
  /** Structurally impossible otherwise, e.g. clicks cannot exceed impressions. */
  'hard_constraint',
  /** Follows from a definition, e.g. a zero denominator is undefined. */
  'mathematical',
  /** Derived from the account's own distribution. */
  'statistical',
  /** Chosen by us. Must be disclosed as such wherever it drives a finding. */
  'internal_heuristic',
  /** Taken from a cited external source. */
  'published_benchmark',
] as const;
export type ThresholdKind = (typeof THRESHOLD_KINDS)[number];

/**
 * Three questions a single confidence value was being asked to answer at once.
 *
 * A report said "0 of 7 findings rest on high-confidence evidence" about an
 * account where every finding was exact arithmetic on complete data. The
 * observation was certain; what was uncertain was the THRESHOLD that called it
 * a problem, and the CAUSE. Collapsing those into one level told the reader we
 * doubted our own sums.
 *
 * The rule that follows: a direct arithmetic finding on valid data has strong
 * evidence EVEN WHEN no benchmark exists. A missing benchmark is a limit on
 * what we can compare against, not a reason to doubt a division.
 */
export type ConfidenceAssessment = {
  /** How directly the DATA supports the observation itself. */
  evidence: Confidence | 'insufficient_data';
  /**
   * How trustworthy and relevant the benchmark is. `not_applicable` when the
   * finding is an internal comparison and no benchmark was involved — which
   * is NOT the same as a weak one.
   */
  benchmark: Confidence | 'insufficient_data' | 'not_applicable';
  /**
   * How certain any proposed EXPLANATION is. Usually low: a low click-through
   * rate does not prove poor creative, and a low conversion rate does not
   * prove a bad landing page.
   */
  causal: Confidence | 'insufficient_data';
  /** One sentence per dimension. A classification without a reason is a guess. */
  evidenceReason: string;
  benchmarkReason: string;
  causalReason: string;
};

/**
 * Where a finding sits in the hierarchy.
 *
 * `primary` — the problem. `secondary` — an independent problem that should
 * stay separate. A symptom that merely describes a primary finding is not
 * emitted as its own finding at all; it becomes a supporting signal on the
 * primary, so its evidence is kept rather than discarded.
 */
export type FindingRole = 'primary' | 'secondary';

/** A metric that contributes to a finding without being a finding itself. */
export type SupportingSignal = {
  /** The rule that produced it, so the signal stays traceable. */
  ruleId: string;
  code: string;
  metric: MetricKey | null;
  observedValue: number | null;
  comparisonValue: number | null;
  comparisonBasis: string | null;
  summary: string;
  evidence: Evidence[];
};

export type Finding = {
  /** Stable code, e.g. SPEND_NO_CONVERSIONS. Recommendations reference it. */
  code: string;
  title: string;
  severity: Severity;
  explanation: string;
  affectedCampaigns: string[];
  evidence: Evidence[];
  relatedRecommendations: string[];
  /** What this finding cannot know from campaign-level CSV alone. */
  limitations: string[];

  /* ── Traceability. REQUIRED: every finding must be explainable back to the
     rule and the number that fired it. These were optional while the rules
     were being retrofitted; making them required is what proves, at compile
     time, that no rule was missed. ── */

  /** Stable rule identity, versioned independently of the display code. */
  ruleId: string;
  category: FindingCategory;
  /**
   * EVIDENCE STRENGTH — how well the data supports the observation.
   *
   * Kept at this name because consumers read it, but its meaning is now
   * precise: it is `confidenceBasis.evidence`, not an average of three
   * things. The benchmark and causal dimensions live beside it.
   */
  confidence: Confidence;
  /** The three dimensions, each with its reason. */
  confidenceBasis?: ConfidenceAssessment;
  /** Primary problem, or an independent secondary one. */
  role?: FindingRole;
  /**
   * Metrics that describe this finding rather than standing alone.
   *
   * Grouping must not lose evidence: when a symptom is absorbed into its
   * cause, its numbers move here instead of disappearing from the report.
   */
  supportingSignals?: SupportingSignal[];
  /** The metric the rule measured, when it measured exactly one. */
  metric: MetricKey | null;
  observedValue: number | null;
  comparisonValue: number | null;
  /** e.g. "rest of account (weighted)". Null when nothing was compared. */
  comparisonBasis: string | null;
  /** What kind of number the threshold is. Drives how the claim is worded. */
  thresholdKind: ThresholdKind;
  /**
   * Findings this one absorbed during root-cause grouping.
   *
   * A campaign with impressions and no clicks also has a zero CTR and zero
   * conversion rate. Reporting all three describes one problem three times,
   * so the cause survives and records what it explained.
   */
  supersedes?: string[];
};

export const PRIORITIES = ['high', 'medium', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

export type Recommendation = {
  code: string;
  title: string;
  priority: Priority;
  /** What is wrong, in plain terms. */
  problem: string;
  evidence: Evidence[];
  suggestedActions: string[];
  /**
   * Qualitative only. We cannot predict a number from campaign-level CSV, and
   * claiming "this will raise CTR 2%" would be fabrication.
   */
  expectedOutcome: string;
  limitations: string[];
  relatedFindings: string[];
  /** How much weight the evidence behind this advice carries. */
  confidence: Confidence;
  /**
   * What the user would have to supply for this to become a firmer
   * conclusion — a search-terms export, conversion values, a longer period.
   * Naming it is more useful than hedging the advice.
   */
  requiredNextData: string[];
};

/* ---------------------------------------------------------------- *
 * Grading
 * ---------------------------------------------------------------- */

export const GRADE_CATEGORIES = [
  'click_engagement',
  'conversion_performance',
  'cost_efficiency',
  'spend_distribution',
  'tracking_coverage',
] as const;
export type GradeCategory = (typeof GRADE_CATEGORIES)[number];

export type CategoryScore = {
  category: GradeCategory;
  /** Null when the CSV lacked the columns to judge it — not zero. */
  score: number | null;
  weight: number;
  /** Every score says why it is what it is. */
  rationale: string;
  /** Whether a benchmark or only internal data informed it. */
  basis: 'benchmark' | 'internal' | 'unavailable';
};

export type CsvPerformanceGrade = {
  /** 0-100 over the categories that could be scored. Null if none could. */
  score: number | null;
  letter: string | null;
  categories: CategoryScore[];
  /** Share of total weight actually scored. 0.4 means 60% was unknowable. */
  coverage: number;
  /**
   * Deliberately not "account health". The CSV cannot see search-term waste,
   * Quality Score, impression share or ad strength.
   */
  scopeNote: string;
};

/* ---------------------------------------------------------------- *
 * Report
 * ---------------------------------------------------------------- */

/**
 * What is being analysed. Produced ONCE by `resolveConfiguration` and read
 * unchanged by every layer — parsing, benchmarking, detection, grading, the
 * report and the PDF.
 *
 * The human labels travel with the ids on purpose. When each consumer looked
 * up its own label, the form, the report body and the PDF could each print a
 * different name for the same selection.
 */
export type AuditContext = {
  platform: Platform;
  platformLabel: string;
  market: Market;
  marketLabel: string;
  /** Canonical industry id, or null when none was selected. */
  industry: string | null;
  industryLabel: string | null;
  /** Required for industries whose business models differ too much to share a benchmark. */
  subcategory: string | null;
  subcategoryLabel: string | null;
  /**
   * The dataset slug the benchmark engine may query — already resolved
   * through the taxonomy, including any subcategory. Null means no key: the
   * engine must not substitute a broader one.
   */
  benchmarkKey: string | null;
  campaignType: CampaignType | null;
  currency: string | null;
  /**
   * Where the currency came from. "You told us" and "we read it off your
   * export" are different claims, and a report that cannot tell them apart
   * cannot be honest about which one it is making. `null` means neither.
   */
  currencySource: 'user' | 'csv' | null;
  reportingPeriod: string | null;
};

/**
 * What span the numbers cover, and how we came to know it.
 *
 * `unknown` is a first-class answer. A report that quietly assumes "last 30
 * days" would attribute every finding to a window nobody stated.
 */
export type ReportingPeriod = {
  /** Printable range, e.g. "2026-01-01 to 2026-01-31". Null when unknown. */
  label: string | null;
  start: string | null;
  end: string | null;
  source: 'user' | 'csv' | 'unknown';
};

export const DATA_WARNINGS = [
  'missing_conversions',
  'missing_conversion_value',
  'missing_cost',
  'missing_impressions',
  'duplicate_rows',
  'totals_row_dropped',
  'zero_impression_campaigns',
  'invalid_numeric_values',
  'no_industry_selected',
  'currency_unknown',
  'reporting_period_unknown',
] as const;
export type DataWarningCode = (typeof DATA_WARNINGS)[number];

export type DataWarning = {
  code: DataWarningCode;
  message: string;
  affectedCampaigns?: string[];
};
