import type {
  AuditContext,
  BenchmarkComparison,
  CsvPerformanceGrade,
  DataWarning,
  Finding,
  Recommendation,
  ReportingPeriod,
} from '../contracts/audit';
import { toAuditContext, type ConfigurationIssue, type ResolvedConfiguration } from '../config';
import { BENCHMARK_RECORDS, BENCHMARK_SOURCES, DATASET_VERSION, compareAll } from '../benchmarks';
import { analyze, type Analysis, type Finding as LegacyFinding } from './analyze';
import { detectFindings } from './detection';
import { gradeWithConfidence, type GradeWithConfidence } from './grading';
import { buildRecommendations } from './recommendations';
import { parseReport, type ParsedReport } from './parse-report';
import type { AdDataset, AnalysisStamp } from '../contracts/canonical';
import { csvAdapter } from '../sources/csv-adapter';
import { CONFIG_VERSION, ENGINE_VERSION } from '../version';
import { RULE_REGISTRY_VERSION } from './detection';
import { assessRestOfAccountComparison } from './comparability';
import { summarize, type MetricTotals } from './metrics';

/**
 * Assembles one audit from the five layers.
 *
 * Orchestrator-owned: this is the only place that knows about all of them, which
 * is what keeps detection, recommendations, benchmarking and grading
 * independently testable.
 *
 * The ordering matters. Findings come from the data; recommendations come from
 * findings; benchmarks are matched separately and may be entirely absent; the
 * grade is computed last because it needs to know which benchmarks were verified.
 */

export type AuditReport = {
  context: AuditContext;
  analysis: Analysis;
  /**
   * The score AND the six confidence dimensions behind it.
   *
   * They travel together because they answer different questions that are
   * easy to confuse: `coverage` says how much of the GRADE could be scored,
   * while `confidence` says separately whether the file was complete, whether
   * its values were valid, which metrics were calculable, which had a
   * benchmark, and how strong the findings' evidence is. One number could not
   * carry four different remedies.
   */
  grade: GradeWithConfidence;
  benchmarks: BenchmarkComparison[];
  findings: Finding[];
  recommendations: Recommendation[];
  dataWarnings: DataWarning[];
  /** Counts describing the INPUT, not the account. */
  ingestion: AdDataset['ingestion'];
  /** Where the data came from, and the fingerprint of the exact bytes. */
  provenance: AdDataset['provenance'];
  /** Everything needed to explain why this report says what it says. */
  stamp: AnalysisStamp;
  /** Resolved from the uploader, then the file, then left unknown. */
  reportingPeriod: ReportingPeriod;
  /**
   * Non-blocking notes from configuration resolution — "no industry selected",
   * "no currency stated". Carried through so the report shows the same
   * reservations the form did, rather than quietly dropping them.
   */
  configurationNotices: ConfigurationIssue[];
  /** Which benchmark dataset produced the comparisons, so an old report stays readable. */
  datasetVersion: string;
  generatedAt: string;
  /** Repeated at the top level so no consumer can render the report without it. */
  scopeNote: string;
};

/**
 * Either a already-adapted dataset, or raw CSV for convenience.
 *
 * `dataset` is the real entry point — it is what a future API adapter will
 * supply. `csv` is kept because the HTTP route and the tests have a string in
 * hand, and it simply runs the CSV adapter for them. There is no third path.
 */
export type BuildAuditInput = {
  csv?: string;
  dataset?: AdDataset;
  /** Filename or account id, carried into provenance. */
  reference?: string | null;
  /** The ONE resolved configuration. Nothing downstream re-derives any of it. */
  config: ResolvedConfiguration;
};

/**
 * Detection findings, in the legacy `{severity, campaign, message}` shape.
 *
 * The API still serves a top-level `findings` array, and this keeps it as a
 * VIEW of the detection output rather than a second engine. It used to be
 * produced by `analyze.ts` with its own thresholds: one upload could report a
 * campaign's CTR against a 2.90% account average in one list and a 3.22% one
 * in the other, and the PDF rendered the wrong list.
 */
function toLegacyFindings(findings: Finding[]): LegacyFinding[] {
  return findings.map((finding) => ({
    // The legacy shape has no `low`, and `info` is the honest demotion.
    severity: finding.severity === 'high' ? 'high' : finding.severity === 'medium' ? 'medium' : 'info',
    campaign: finding.affectedCampaigns[0] ?? 'Account',
    message: finding.title,
  }));
}

/**
 * Warnings about the FILE, distinct from findings about the ACCOUNT.
 *
 * A missing column is not a performance problem — it is a gap in what we were
 * given, and conflating the two would tell someone their account is failing
 * when their export was simply incomplete.
 */
/**
 * The uploader's word first, the file's own dates second, unknown third.
 *
 * The uploader wins because they know what they exported; the file is only
 * consulted when they said nothing. Neither is invented.
 */
function resolveReportingPeriod(report: ParsedReport, context: AuditContext): ReportingPeriod {
  const stated = context.reportingPeriod?.trim();
  if (stated) return { label: stated, start: null, end: null, source: 'user' };

  const detected = report.reportingPeriod;
  if (detected) {
    return {
      label: `${detected.start} to ${detected.end}`,
      start: detected.start,
      end: detected.end,
      source: 'csv',
    };
  }

  return { label: null, start: null, end: null, source: 'unknown' };
}

/**
 * Parser issue codes mapped onto the contract's warning codes.
 *
 * Only two names already existed in the contract; the rest are real problems
 * with the file that the warning vocabulary had no word for, so they land on
 * the closest honest one rather than being dropped.
 */
const PARSE_ISSUE_WARNING_CODES: Record<string, string> = {
  totals_row_dropped: 'totals_row_dropped',
  duplicate_header: 'duplicate_rows',
  preamble_skipped: 'totals_row_dropped',
  ambiguous_number: 'invalid_numeric_values',
  invalid_numeric_values: 'invalid_numeric_values',
  clicks_exceed_impressions: 'invalid_numeric_values',
  conversions_exceed_clicks: 'invalid_numeric_values',
  negative_counts: 'invalid_numeric_values',
  currency_conflict: 'currency_unknown',
  encoding_suspect: 'invalid_numeric_values',
};

function collectDataWarnings(
  report: ParsedReport,
  context: AuditContext,
  reportingPeriod: ReportingPeriod,
): DataWarning[] {
  const warnings: DataWarning[] = [];
  const has = (column: string) => report.recognized.includes(column as never);

  if (!has('conversions')) {
    warnings.push({
      code: 'missing_conversions',
      message: 'The export has no conversions column, so conversion rate, cost per conversion and return on ad spend cannot be calculated.',
    });
  } else if (!has('conversionValue')) {
    warnings.push({
      code: 'missing_conversion_value',
      message: 'Conversions are present but conversion value is not, so return on ad spend cannot be calculated.',
    });
  }

  if (!has('cost')) {
    warnings.push({ code: 'missing_cost', message: 'The export has no cost column, so no spend-based metric can be calculated.' });
  }
  if (!has('impressions')) {
    warnings.push({ code: 'missing_impressions', message: 'The export has no impressions column, so click-through rate cannot be calculated.' });
  }

  const seen = new Map<string, number>();
  for (const row of report.rows) seen.set(row.name, (seen.get(row.name) ?? 0) + 1);
  const duplicated = [...seen.entries()].filter(([, count]) => count > 1).map(([name]) => name);
  if (duplicated.length > 0) {
    warnings.push({
      code: 'duplicate_rows',
      message: 'The same campaign appears on more than one row. Rows were summed, but a segmented export can also mean the date range is split.',
      affectedCampaigns: duplicated,
    });
  }

  // Grouped first. A day-segmented export puts one campaign on many rows, and
  // counting ROWS reported a campaign that served half a million impressions
  // as "no impressions" because one of its days was zero. Detection's own
  // ZERO_IMPRESSIONS rule groups correctly, so the two layers contradicted
  // each other inside one report.
  const impressionsByCampaign = new Map<string, number | null>();
  for (const row of report.rows) {
    const running = impressionsByCampaign.get(row.name);
    if (row.impressions === null) {
      if (!impressionsByCampaign.has(row.name)) impressionsByCampaign.set(row.name, null);
      continue;
    }
    impressionsByCampaign.set(row.name, (running ?? 0) + row.impressions);
  }
  const noImpressions = [...impressionsByCampaign.entries()]
    .filter(([, total]) => total === 0)
    .map(([name]) => name);
  if (noImpressions.length > 0) {
    warnings.push({
      code: 'zero_impression_campaigns',
      message: 'Some campaigns recorded no impressions in this period. They may be paused or not serving.',
      affectedCampaigns: noImpressions,
    });
  }

  // Everything the parser noticed about the FILE. These used to have no way to
  // reach the user at all: a totals row dropped, a cell that could have been
  // either 1,234 or 1.234, 500 clicks on 10 impressions — all computed, none
  // shown.
  for (const issue of report.issues ?? []) {
    warnings.push({
      code: (PARSE_ISSUE_WARNING_CODES[issue.code] ?? 'invalid_numeric_values') as DataWarning['code'],
      message: issue.message,
      ...(issue.campaigns && issue.campaigns.length > 0 ? { affectedCampaigns: issue.campaigns } : {}),
    });
  }

  if (!context.industry) {
    warnings.push({
      code: 'no_industry_selected',
      message: 'No industry was selected, so benchmark matching can only fall back to broader figures, and may find none at all.',
    });
  }
  if (!context.currency) {
    warnings.push({
      code: 'currency_unknown',
      message:
        'No currency was stated for this account, so cost figures are reported exactly as they appear in your file and are not compared against cost benchmarks. Selecting a market does not tell us the currency.',
    });
  }
  if (reportingPeriod.source === 'unknown') {
    warnings.push({
      code: 'reporting_period_unknown',
      message:
        'Neither the export nor the upload stated the period these numbers cover, so no date range is quoted anywhere in this report.',
    });
  }

  return warnings;
}

/** The basis string detection stamps on an internal comparison. */
const REST_OF_ACCOUNT_BASIS = 'rest of account (weighted)';

/**
 * The comparability stage.
 *
 * Detection compares a campaign against the rest of its account. That is
 * usually fair and sometimes is not — campaigns in one export can be chasing
 * different objectives, counting different conversion actions, or running on
 * surfaces whose economics do not resemble each other, and a campaign-level
 * CSV states none of those things.
 *
 * So rather than assert the comparison was sound, each one is assessed and
 * what the file could not establish is written into the finding's own
 * limitations. A comparison judged unsound is dropped rather than shown with
 * a caveat nobody reads.
 *
 * Deliberately a separate stage over finished findings rather than a hook
 * inside each rule: the rules stay about detection, and the question "was
 * this comparison fair?" gets one answer in one place.
 */
function applyComparability(
  findings: Finding[],
  analysis: Analysis,
  context: AuditContext,
  reportingPeriod: ReportingPeriod,
): Finding[] {
  const period =
    reportingPeriod.start && reportingPeriod.end
      ? { start: reportingPeriod.start, end: reportingPeriod.end, stated: true }
      : null;

  const availabilityOf = (totals: MetricTotals) => ({
    impressions: totals.impressions !== null,
    clicks: totals.clicks !== null,
    cost: totals.cost !== null,
    conversions: totals.conversions !== null,
    conversionValue: totals.conversionValue !== null,
  });

  const toTotals = (campaign: Analysis['campaigns'][number]): MetricTotals => ({
    impressions: campaign.impressions,
    clicks: campaign.clicks,
    cost: campaign.cost,
    conversions: campaign.conversions,
    conversionValue: campaign.conversionValue,
  });

  const kept: Finding[] = [];
  for (const finding of findings) {
    const name = finding.affectedCampaigns[0];
    if (finding.comparisonBasis !== REST_OF_ACCOUNT_BASIS || !finding.metric || !name) {
      kept.push(finding);
      continue;
    }

    const campaign = analysis.campaigns.find((entry) => entry.name === name);
    if (!campaign) {
      kept.push(finding);
      continue;
    }
    const rest = summarize(analysis.campaigns.filter((entry) => entry.name !== name).map(toTotals));

    const assessment = assessRestOfAccountComparison({
      campaignLabel: name,
      platform: context.platform,
      metric: finding.metric,
      reportingPeriod: period,
      currency: context.currency,
      campaignAvailable: availabilityOf(toTotals(campaign)),
      restAvailable: availabilityOf(rest),
      campaignType: context.campaignType,
      restCampaignType: context.campaignType,
    });

    if (assessment.verdict === 'rejected') continue;

    kept.push(
      assessment.disclosures.length === 0
        ? finding
        : {
            ...finding,
            // Appended, not replaced: the rule's own caveats still apply.
            limitations: [...finding.limitations, ...assessment.disclosures],
          },
    );
  }

  return kept;
}

export function buildAuditReport(input: BuildAuditInput): AuditReport {
  const context: AuditContext = toAuditContext(input.config);
  const dataset =
    input.dataset ??
    csvAdapter.load({
      payload: input.csv ?? '',
      reference: input.reference ?? null,
      config: input.config,
    });

  // The CSV-shaped parse, for the engines that still read it. A future
  // adapter will not supply one, which is why this throws rather than
  // silently analysing nothing.
  const report = dataset.report;
  if (!report) {
    throw new Error(
      `Source "${dataset.provenance.kind}" produced no parsed report. The detection engine still requires one; see KNOWN_LIMITATIONS.md.`,
    );
  }

  /**
   * A currency the EXPORT stated is better evidence than silence.
   *
   * Meta writes `Amount spent (PKR)` and Google often carries a currency
   * column; that suffix was previously parsed and thrown away while the report
   * said the currency was unknown. We adopt it only when the uploader stated
   * nothing — their word still wins — and the report records where it came
   * from, because "read from your file" and "you told us" are different claims.
   */
  if (context.currency === null && report.detectedCurrency) {
    context.currency = report.detectedCurrency;
    context.currencySource = 'csv';
  } else if (context.currency !== null) {
    context.currencySource = 'user';
  }

  const analysis = analyze(report, context.platform);
  const reportingPeriod = resolveReportingPeriod(report, context);

  const detected = detectFindings(report, context);
  const findings = applyComparability(detected, analysis, context, reportingPeriod);

  // The legacy array is a view of the same findings, not a second opinion.
  analysis.findings = toLegacyFindings(findings);

  const recommendations = buildRecommendations(findings, {
    platform: context.platform,
    currency: context.currency,
    industry: context.industry,
    // Without the subcategory an Automotive audit falls back to the mixed
    // dialect, and a workshop is advised as though it might be a dealership.
    subcategory: context.subcategory,
    reportingPeriod: reportingPeriod.label,
  });

  const benchmarks = compareAll({
    market: context.market,
    platform: context.platform,
    // The SELECTION travels, not just the resolved key. A null key cannot
    // distinguish "no industry chosen" — where a cross-industry figure is an
    // honest answer — from "Automotive chosen, subcategory missing", where it
    // is not. The comparison layer needs both to tell them apart.
    industry: context.industry,
    subcategory: context.subcategory,
    benchmarkKey: context.benchmarkKey,
    campaignType: context.campaignType,
    actuals: {
      ctr: analysis.summary.ctr,
      cpc: analysis.summary.averageCpc,
      cpm: analysis.summary.cpm,
      conversionRate: analysis.summary.conversionRate,
      cpa: analysis.summary.cpa,
      roas: analysis.summary.roas,
    },
    records: BENCHMARK_RECORDS,
    sources: BENCHMARK_SOURCES,
    currency: context.currency,
  });

  const grade = gradeWithConfidence({
    analysis,
    findings,
    comparisons: benchmarks,
    platform: context.platform,
    report,
    market: context.market,
    // One upload is one observation. The historical dimension reports itself
    // as unmeasurable rather than being quietly omitted.
    observations: 1,
  });

  return {
    context,
    analysis,
    grade,
    benchmarks,
    findings,
    recommendations,
    dataWarnings: collectDataWarnings(report, context, reportingPeriod),
    ingestion: dataset.ingestion,
    provenance: dataset.provenance,
    stamp: {
      engineVersion: ENGINE_VERSION,
      ruleRegistryVersion: RULE_REGISTRY_VERSION,
      benchmarkDatasetVersion: DATASET_VERSION,
      configVersion: CONFIG_VERSION,
      analyzedAt: new Date().toISOString(),
      inputFingerprint: dataset.provenance.fingerprint,
      sourceAdapter: dataset.provenance.adapter,
    },
    reportingPeriod,
    configurationNotices: input.config.notices,
    datasetVersion: DATASET_VERSION,
    generatedAt: new Date().toISOString(),
    scopeNote: grade.scopeNote,
  };
}
