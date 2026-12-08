/**
 * Public surface of the benchmark engine.
 *
 * Everything here is built to behave correctly with an EMPTY dataset.
 * "No benchmark available" is a supported, fully-described outcome — not an
 * error, not a blank, and never a borrowed number from another market.
 */

import {
  BENCHMARK_CONFIDENCE,
  CAMPAIGN_TYPES,
  MARKETS,
  METRICS,
  MONEY_METRICS,
  PLATFORMS,
  type BenchmarkConfidence,
  type BenchmarkRecord,
  type BenchmarkSource,
  type CampaignType,
  type Market,
  type MatchPrecision,
  type MetricKey,
  type Platform,
} from '../contracts/audit';
import { findIndustry, isKnownCurrency, resolveIndustryId, supportsCampaignType } from '../config';
import { findBenchmark, diagnoseMiss, industryWasRelaxed } from './matching';
import {
  ALLOW_CROSS_INDUSTRY_FALLBACK_WHEN_INDUSTRY_SUPPLIED,
  resolveIndustryScope,
  toSourceMap,
  type UnavailableDetail,
} from './comparison';

export {
  INDUSTRIES,
  OTHER_INDUSTRY_SLUG,
  findIndustry,
  isKnownIndustry,
  resolveIndustrySlug,
  normalizeIndustrySlug,
  industrySlugs,
  industryOptions,
  type Industry,
} from './taxonomy';

export {
  findBenchmark,
  diagnoseMiss,
  industryWasRelaxed,
  CASCADE,
  SOURCE_CONFLICT_POLICY,
  type BenchmarkQuery,
  type BenchmarkMatch,
} from './matching';

export {
  compareToBenchmark,
  compareAll,
  assessDifference,
  resolveIndustryScope,
  toSourceMap,
  ALLOW_CROSS_INDUSTRY_FALLBACK_WHEN_INDUSTRY_SUPPLIED,
  IN_LINE_TOLERANCE_PCT,
  PRECISION_RANK,
  UNAVAILABLE_DETAILS,
  type BenchmarkComparisonPlus,
  type ComparisonContext,
  type CompareAllInput,
  type IndustryScope,
  type MatchedScope,
  type SourceRegister,
  type UnavailableDetail,
} from './comparison';

export { benchmarkKeyFor, requiresSubcategory, reachableBenchmarkKeys, INDUSTRY_DEFINITIONS } from '../config';

/* ══════════════════════════════════════════════════════════════════════ *
 * DATASET
 * ----------------------------------------------------------------------
 * Imported statically. This used to be a `require()` inside a try/catch,
 * from when `./sources` and `./seed-data` were still being authored and this
 * module had to compile without them. They exist now, and the catch had
 * stopped being defensive: under the ESM test runner `require` is not
 * defined, so every test silently ran against an EMPTY dataset and any
 * assertion about a real benchmark passed by accident.
 *
 * A missing dataset file should break the build loudly, not quietly turn
 * every comparison into "no benchmark available".
 * ══════════════════════════════════════════════════════════════════════ */

import { BENCHMARK_SOURCES as SOURCE_DATA } from './sources';
import { BENCHMARK_RECORDS as RECORD_DATA, DATASET_VERSION as VERSION } from './seed-data';

/** Every source a record may cite. A record citing anything else is unusable. */
export const BENCHMARK_SOURCES: BenchmarkSource[] = SOURCE_DATA;

/**
 * The shipped records. Global/US only today — `pakistan` is deliberately
 * empty, because nothing published for it met the bar. See seed-data.ts.
 */
export const BENCHMARK_RECORDS: BenchmarkRecord[] = RECORD_DATA;

export const DATASET_VERSION: string = VERSION;

/** True when a real dataset was found. The UI may want to say so plainly. */
export const HAS_BENCHMARK_DATASET: boolean = BENCHMARK_RECORDS.length > 0 && BENCHMARK_SOURCES.length > 0;

/* ──────────────────────────────────────────────────────────────────────
 * Availability — answered BEFORE the user uploads anything
 * ────────────────────────────────────────────────────────────────────── */

export type MetricAvailability = {
  metric: MetricKey;
  available: boolean;
  /** Best precision obtainable for this metric, or `unavailable`. */
  bestPrecision: MatchPrecision;
  confidence: BenchmarkConfidence | null;
  sourceId: string | null;
  sourceName: string | null;
  /** Populated only when `available` is false. */
  reason: 'no_benchmark_for_market' | 'no_benchmark_for_industry' | 'no_benchmark_for_metric' | null;
  /** Which specific rule produced the reason. Null when available. */
  detail: UnavailableDetail | null;
};

export type BenchmarkAvailability = {
  market: Market;
  platform: Platform;
  /** Canonical industry id, or the raw text when unrecognised, or null. */
  industry: string | null;
  /** The subcategory, when one was supplied. */
  subcategory: string | null;
  /**
   * The dataset slug actually queried. Null when the selection addresses none
   * — which is a real state, not an empty one: Automotive files its data under
   * two subcategories and has no key of its own.
   */
  benchmarkKey: string | null;
  /** True when the selection needs a subcategory that was not supplied. */
  subcategoryRequired: boolean;
  /** True when the caller passed an industry we do not have in the taxonomy. */
  industryRecognised: boolean;
  datasetVersion: string;
  metrics: MetricAvailability[];
  availableMetrics: MetricKey[];
  unavailableMetrics: MetricKey[];
  /** Share of requested metrics with any benchmark at all, 0–1. */
  coverage: number;
  /** One line the UI can show verbatim. */
  summary: string;
};

export type AvailabilityOptions = {
  /** Defaults to the loaded dataset; pass explicitly in tests. */
  records?: BenchmarkRecord[];
  sources?: BenchmarkSource[] | Map<string, BenchmarkSource>;
  /** Required when `industry` is a parent that files its data by subcategory. */
  subcategory?: string | null;
  /** Already-resolved dataset key, if the caller has one. */
  benchmarkKey?: string | null;
  /** Campaign type is usually unknown pre-upload, hence the null default. */
  campaignType?: CampaignType | null;
  metrics?: readonly MetricKey[];
  datasetVersion?: string;
};

/**
 * What will and will not be benchmarked for this market/platform/industry.
 *
 * Deliberately conservative, and in three ways. A metric counts as available
 * only if a usable record matched inside the market+platform boundary, AND its
 * source is in the register, AND the match actually tested the industry that
 * was asked for. The third is the one this function used to get wrong: it
 * promised coverage for Automotive and would then have delivered the
 * cross-industry figure. Promising a benchmark and then showing somebody
 * else's is worse than promising nothing.
 *
 * `industry` takes a selection — an industry id, a subcategory id or an alias
 * — and is resolved to a dataset key through the registry. It is not a slug
 * this function derives.
 */
export function getBenchmarkAvailability(
  market: Market,
  platform: Platform,
  industry: string | null,
  options: AvailabilityOptions = {},
): BenchmarkAvailability {
  const records = options.records ?? BENCHMARK_RECORDS;
  const sourceMap = toSourceMap(options.sources ?? BENCHMARK_SOURCES);
  const metrics = options.metrics ?? METRICS;
  const campaignType = options.campaignType ?? null;
  const datasetVersion = options.datasetVersion ?? DATASET_VERSION;
  const subcategory = options.subcategory ?? null;

  const scope = resolveIndustryScope(industry, subcategory, options.benchmarkKey);
  const canonicalIndustry = resolveIndustryId(industry);
  const industryRecognised = industry === null || industry === undefined ? true : canonicalIndustry !== null;
  // Unrecognised free text is still reported back verbatim: the caller needs to
  // see what it asked for, and `industryRecognised` already says we did not
  // know it.
  const reportedIndustry = canonicalIndustry ?? (typeof industry === 'string' && industry.trim() ? industry.trim() : null);
  const subcategoryRequired = scope.blocked === 'subcategory_required';

  const blockedRow = (metric: MetricKey, detail: UnavailableDetail): MetricAvailability => ({
    metric,
    available: false,
    bestPrecision: 'unavailable' as MatchPrecision,
    confidence: null,
    sourceId: null,
    sourceName: null,
    reason: 'no_benchmark_for_industry',
    detail,
  });

  const rows: MetricAvailability[] = metrics.map((metric) => {
    // A selection that addresses no key is answered before any search, so no
    // parent-level guess can be produced even by accident.
    if (scope.blocked) return blockedRow(metric, scope.blocked);

    const query = { market, platform, industry: scope.key, campaignType, metric };
    const match = findBenchmark(records, query);
    const source = match ? sourceMap.get(match.record.sourceId) : undefined;

    if (!match || !source) {
      return {
        metric,
        available: false,
        bestPrecision: 'unavailable' as MatchPrecision,
        confidence: null,
        sourceId: null,
        sourceName: null,
        reason: diagnoseMiss(records, query) ?? 'no_benchmark_for_metric',
        detail: null,
      };
    }

    // The same gate `compareToBenchmark` applies, applied here too — otherwise
    // availability would promise what comparison then refuses, and the user
    // would be told their industry is covered right up until the report says
    // it is not.
    if (
      !ALLOW_CROSS_INDUSTRY_FALLBACK_WHEN_INDUSTRY_SUPPLIED &&
      scope.supplied &&
      industryWasRelaxed(match.precision)
    ) {
      return blockedRow(metric, 'industry_relaxation_refused');
    }

    return {
      metric,
      available: true,
      bestPrecision: match.precision,
      confidence: match.record.confidence,
      sourceId: source.id,
      sourceName: source.name,
      reason: null,
      detail: null,
    };
  });

  const availableMetrics = rows.filter((r) => r.available).map((r) => r.metric);
  const unavailableMetrics = rows.filter((r) => !r.available).map((r) => r.metric);
  const coverage = metrics.length === 0 ? 0 : availableMetrics.length / metrics.length;

  const scopeLabel = scope.key ? ` / ${scope.key}` : reportedIndustry ? ` / ${reportedIndustry}` : '';
  const definition = subcategoryRequired ? findIndustry(industry) : null;
  const summary = subcategoryRequired
    ? `${definition?.label ?? reportedIndustry} is benchmarked by subcategory, not as a whole. Choose ${
        definition?.subcategories.map((entry) => `“${entry.label}”`).join(' or ') ?? 'a subcategory'
      } — the figures differ too much to share one number.`
    : availableMetrics.length === 0
      ? `No benchmarks available for ${market} / ${platform}${scopeLabel}. Your report will show your own figures without comparison.`
      : `${availableMetrics.length} of ${metrics.length} metrics can be benchmarked for ${market} / ${platform}${scopeLabel}.`;

  return {
    market,
    platform,
    industry: reportedIndustry,
    subcategory,
    benchmarkKey: scope.key,
    subcategoryRequired,
    industryRecognised,
    datasetVersion,
    metrics: rows,
    availableMetrics,
    unavailableMetrics,
    coverage,
    summary,
  };
}

/* ──────────────────────────────────────────────────────────────────────
 * Dataset metadata validation
 * ──────────────────────────────────────────────────────────────────────
 * A guard, not a repair. It REPORTS what is missing and fills in nothing: a
 * validator that supplied a default date, a default currency or a plausible
 * sample size would be manufacturing provenance, which is the one thing a
 * benchmark may never have done to it.
 *
 * The shipped dataset is clean today. This exists so it stays that way after a
 * research agent adds the next source, because the metadata the spec requires
 * — who published it, when, over what window, by what method, on how big a
 * sample — is what separates a benchmark from a number somebody remembered.
 * ────────────────────────────────────────────────────────────────────── */

export type DatasetIssue = {
  scope: 'record' | 'source' | 'dataset';
  /** Identifies the offending entry as precisely as the data allows. */
  subject: string;
  code: string;
  /** Written to be read by whoever has to fix the data. */
  message: string;
};

export type DatasetValidation = {
  ok: boolean;
  issues: DatasetIssue[];
  recordsChecked: number;
  sourcesChecked: number;
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** ISO calendar date. A publication date we cannot order is not a date. */
function isIsoDate(value: unknown): boolean {
  if (!isNonEmptyString(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return false;
  const parsed = new Date(`${value.trim()}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime());
}

/**
 * Check every shipped record and source for the metadata the spec requires.
 *
 * Defaults to the loaded dataset. Pass fixtures to test the validator itself.
 */
export function validateBenchmarkDataset(
  records: readonly BenchmarkRecord[] = BENCHMARK_RECORDS,
  sources: readonly BenchmarkSource[] = BENCHMARK_SOURCES,
): DatasetValidation {
  const issues: DatasetIssue[] = [];
  const add = (scope: DatasetIssue['scope'], subject: string, code: string, message: string): void => {
    issues.push({ scope, subject, code, message });
  };

  /* ── sources ──────────────────────────────────────────────────────── */
  const byId = new Map<string, BenchmarkSource>();

  for (const [index, source] of sources.entries()) {
    const subject = isNonEmptyString(source?.id) ? source.id : `sources[${index}]`;

    if (!isNonEmptyString(source?.id)) add('source', subject, 'source_id_missing', 'Source has no id, so no record can cite it.');
    else if (byId.has(source.id)) add('source', subject, 'source_id_duplicated', 'Two sources share this id; a citation would be ambiguous.');
    else byId.set(source.id, source);

    if (!isNonEmptyString(source?.name)) add('source', subject, 'source_name_missing', 'A benchmark must name who published it.');
    if (!isNonEmptyString(source?.url)) add('source', subject, 'source_url_missing', 'A benchmark must be traceable to a page a reader can open.');
    else if (!/^https?:\/\//i.test(source.url.trim())) add('source', subject, 'source_url_invalid', `“${source.url}” is not an http(s) URL.`);

    if (!isIsoDate(source?.publishedAt)) add('source', subject, 'published_at_invalid', 'Publication date must be an ISO yyyy-mm-dd date.');
    if (!isNonEmptyString(source?.collectionPeriod)) {
      add('source', subject, 'collection_period_missing', 'State the window the data covers, or state that the source does not.');
    }
    if (!isNonEmptyString(source?.methodology)) add('source', subject, 'methodology_missing', 'How the figures were produced decides whether they can be used at all.');

    if (!isNonEmptyString(source?.market) || !(MARKETS as readonly string[]).includes(source.market)) {
      add('source', subject, 'market_invalid', `“${String(source?.market)}” is not a market in the registry.`);
    }
    if (!isNonEmptyString(source?.platform) || !(PLATFORMS as readonly string[]).includes(source.platform)) {
      add('source', subject, 'platform_invalid', `“${String(source?.platform)}” is not a platform in the registry.`);
    }
    if (!(BENCHMARK_CONFIDENCE as readonly string[]).includes(source?.confidence)) {
      add('source', subject, 'confidence_invalid', `“${String(source?.confidence)}” is not a confidence level.`);
    }

    // A null sample size is allowed only for a source we refused. For one we
    // are willing to quote, "how many campaigns" is not optional.
    if (source?.confidence !== 'insufficient') {
      if (typeof source?.sampleSize !== 'number' || !Number.isFinite(source.sampleSize) || source.sampleSize <= 0) {
        add('source', subject, 'sample_size_missing', 'A usable source must state how large its sample was.');
      }
    }
  }

  /* ── records ──────────────────────────────────────────────────────── */
  const seenKeys = new Map<string, string>();

  for (const [index, record] of records.entries()) {
    const subject = `${String(record?.market)}/${String(record?.platform)}/${String(record?.industry)}/${String(
      record?.campaignType,
    )}/${String(record?.metric)} [${index}]`;

    const marketOk = isNonEmptyString(record?.market) && (MARKETS as readonly string[]).includes(record.market);
    const platformOk = isNonEmptyString(record?.platform) && (PLATFORMS as readonly string[]).includes(record.platform);
    if (!marketOk) add('record', subject, 'market_invalid', `“${String(record?.market)}” is not a market in the registry.`);
    if (!platformOk) add('record', subject, 'platform_invalid', `“${String(record?.platform)}” is not a platform in the registry.`);

    if (!isNonEmptyString(record?.industry)) {
      add('record', subject, 'industry_missing', 'Every record states which industry it describes, even if that is `other`.');
    }

    if (record?.campaignType !== null) {
      if (!isNonEmptyString(record?.campaignType) || !(CAMPAIGN_TYPES as readonly string[]).includes(record.campaignType)) {
        add('record', subject, 'campaign_type_invalid', `“${String(record?.campaignType)}” is not a campaign type.`);
      } else if (platformOk && !supportsCampaignType(record.platform, record.campaignType)) {
        add('record', subject, 'campaign_type_unsupported', `${record.platform} does not run ${record.campaignType} campaigns.`);
      }
    }

    const metricOk = isNonEmptyString(record?.metric) && (METRICS as readonly string[]).includes(record.metric);
    if (!metricOk) add('record', subject, 'metric_invalid', `“${String(record?.metric)}” is not a metric in the registry.`);

    if (typeof record?.value !== 'number' || !Number.isFinite(record.value) || record.value <= 0) {
      add('record', subject, 'value_invalid', 'A benchmark value must be a finite number above zero.');
    }

    // Money needs a unit; a ratio has none. A CTR carrying a currency means
    // somebody copied the wrong column.
    if (metricOk && MONEY_METRICS.includes(record.metric)) {
      if (!isNonEmptyString(record?.currency)) {
        add('record', subject, 'currency_missing', `${record.metric} is denominated in money and must state its currency.`);
      } else if (!isKnownCurrency(record.currency)) {
        add('record', subject, 'currency_unknown', `“${record.currency}” is not a currency code in the registry.`);
      }
    } else if (metricOk && record?.currency !== null) {
      add('record', subject, 'currency_unexpected', `${record.metric} is a ratio and must carry a null currency, not “${String(record.currency)}”.`);
    }

    if (!(BENCHMARK_CONFIDENCE as readonly string[]).includes(record?.confidence)) {
      add('record', subject, 'confidence_invalid', `“${String(record?.confidence)}” is not a confidence level.`);
    }
    if (!isNonEmptyString(record?.datasetVersion)) {
      add('record', subject, 'dataset_version_missing', 'Every record states which dataset version it belongs to.');
    }

    /* ── attribution ───────────────────────────────────────────────── */
    const source = isNonEmptyString(record?.sourceId) ? byId.get(record.sourceId) : undefined;
    if (!isNonEmptyString(record?.sourceId)) {
      add('record', subject, 'source_id_missing', 'An unattributed number is not shippable.');
    } else if (!source) {
      add('record', subject, 'source_unknown', `Cites “${record.sourceId}”, which is not in the source register.`);
    } else {
      if (source.market !== record.market || source.platform !== record.platform) {
        add(
          'record',
          subject,
          'source_scope_mismatch',
          `Cites a ${source.market}/${source.platform} source for a ${record.market}/${record.platform} figure.`,
        );
      }
      if (record.confidence === 'verified' && source.confidence !== 'verified') {
        add('record', subject, 'confidence_exceeds_source', `Claims verified, but ${source.id} is ${source.confidence}.`);
      }
    }

    /* ── one number per key ────────────────────────────────────────── */
    // Two sources on the same key are never averaged (SOURCE_CONFLICT_POLICY),
    // so the winner would be decided by list order alone. That is too quiet a
    // way to drop a published figure; it is reported here instead.
    const key = `${String(record?.market)}|${String(record?.platform)}|${String(record?.industry)}|${String(
      record?.campaignType,
    )}|${String(record?.metric)}`;
    const existing = seenKeys.get(key);
    if (existing !== undefined) {
      add(
        'record',
        subject,
        'duplicate_benchmark_key',
        `Also covered by “${existing}”. Benchmarks are never combined, so one of the two would be silently dropped. Seed only the edition you intend to publish.`,
      );
    } else {
      seenKeys.set(key, isNonEmptyString(record?.sourceId) ? record.sourceId : subject);
    }
  }

  return { ok: issues.length === 0, issues, recordsChecked: records.length, sourcesChecked: sources.length };
}
