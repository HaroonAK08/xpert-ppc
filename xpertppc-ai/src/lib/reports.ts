export type Finding = { severity: 'high' | 'medium' | 'info'; campaign: string; message: string };

export type CampaignSummary = {
  name: string;
  impressions: number | null;
  clicks: number | null;
  cost: number | null;
  conversions: number | null;
  conversionValue: number | null;
  ctr: number | null;
  cpc: number | null;
  conversionRate: number | null;
  cpa: number | null;
  roas: number | null;
};

export type Analysis = {
  summary: {
    campaigns: number;
    impressions: number | null;
    clicks: number | null;
    cost: number | null;
    conversions: number | null;
    conversionValue: number | null;
    ctr: number | null;
    averageCpc: number | null;
    conversionRate: number | null;
    cpa: number | null;
    roas: number | null;
  };
  campaigns: CampaignSummary[];
  findings: Finding[];
  missing: string[];
  limitations: string[];
  reportId?: string | null;
  audit?: AuditPayload;
};

/**
 * The metric tiles, defined once.
 *
 * The live page and the saved-report page used to keep separate copies, and
 * the saved copy quietly lost Impressions, Conversion rate and Avg. CPC — a
 * shared link was a thinner report than the one it came from.
 */
export const SUMMARY_METRICS: {
  key: keyof Analysis['summary'];
  label: string;
  digits: number;
  suffix?: string;
  /** Denominated in money, so it must never be printed without its unit. */
  money?: boolean;
}[] = [
  { key: 'impressions', label: 'Impressions', digits: 0 },
  { key: 'clicks', label: 'Clicks', digits: 0 },
  { key: 'cost', label: 'Cost', digits: 2, money: true },
  { key: 'conversions', label: 'Conversions', digits: 0 },
  // The file carries it and the grade is scored on it, so it belongs on the
  // face of the report rather than only inside a finding.
  { key: 'conversionValue', label: 'Conversion value', digits: 2, money: true },
  { key: 'ctr', label: 'CTR', digits: 2, suffix: '%' },
  { key: 'averageCpc', label: 'Avg. CPC', digits: 2, money: true },
  { key: 'conversionRate', label: 'Conversion rate', digits: 2, suffix: '%' },
  { key: 'cpa', label: 'Cost per conversion', digits: 2, money: true },
  { key: 'roas', label: 'ROAS', digits: 2, suffix: 'x' },
];

/* ---------------------------------------------------------------- *
 * The audit layers. Mirrors backend/src/contracts/audit.ts.
 * ---------------------------------------------------------------- */

export type Market = string;

/**
 * Display fallback for market ids, NOT a selectable taxonomy.
 *
 * The form reads markets from `/api/v1/config` and nothing else. This map
 * exists only so a report saved before the API attached `marketLabel` to its
 * context still renders a readable name instead of `global_us`. Adding a
 * market here does not make it selectable, and must not.
 */
const LEGACY_MARKET_LABELS: Record<string, string> = {
  global_us: 'Global / US',
  pakistan: 'Pakistan',
};

export type ReportingPeriod = {
  label: string | null;
  start: string | null;
  end: string | null;
  source: 'user' | 'csv' | 'unknown';
};

export type Evidence = { label: string; value: string };

export type Severity = 'high' | 'medium' | 'low' | 'info';

export type SupportingSignal = {
  ruleId: string;
  code: string;
  metric: string | null;
  observedValue: number | null;
  comparisonValue: number | null;
  comparisonBasis: string | null;
  summary: string;
  evidence: Evidence[];
};

/** Three questions, kept apart. Mirrors ConfidenceAssessment on the server. */
export type ConfidenceAssessment = {
  evidence: string;
  benchmark: string;
  causal: string;
  evidenceReason: string;
  benchmarkReason: string;
  causalReason: string;
};

export type AuditFinding = {
  code: string;
  title: string;
  severity: Severity;
  explanation: string;
  affectedCampaigns: string[];
  evidence: Evidence[];
  limitations: string[];
  relatedRecommendations?: string[];
  /** Primary problem, or an independent secondary one. */
  role?: 'primary' | 'secondary';
  /** Numbers kept from findings absorbed during grouping. */
  supportingSignals?: SupportingSignal[];
  /** Evidence / benchmark / cause, each with its reason. Never averaged. */
  confidenceBasis?: ConfidenceAssessment;
  confidence?: string;
};

export type AuditRecommendation = {
  code: string;
  title: string;
  priority: 'high' | 'medium' | 'low';
  problem: string;
  evidence: Evidence[];
  suggestedActions: string[];
  expectedOutcome: string;
  limitations: string[];
};

/** How closely a benchmark matched. `exact` and `industry` tested the industry; the rest did not. */
export type MatchPrecision = 'exact' | 'industry' | 'campaign_type' | 'platform_market' | 'unavailable';

export type BenchmarkComparison =
  | {
      available: true;
      metric: string;
      actual: number;
      benchmark: number;
      differencePct: number;
      assessment: 'better' | 'worse' | 'in_line';
      precision: MatchPrecision;
      currency: string | null;
      /** What the matched record actually describes. Optional: older payloads omit it. */
      matchedIndustry?: string | null;
      matchedCampaignType?: string | null;
      datasetVersion?: string;
      source: {
        name: string; url: string; publishedAt: string; collectionPeriod: string;
        methodology: string; sampleSize: number | null; confidence: string;
      };
    }
  | { available: false; metric: string; actual: number | null; reason: string; detail?: string };

export type CategoryScore = {
  category: string;
  score: number | null;
  weight: number;
  rationale: string;
  basis: 'benchmark' | 'internal' | 'unavailable';
};

/**
 * The labels travel with the ids from the API. They are optional here because
 * a report saved before that change still has to render.
 */
export type AuditContext = {
  platform: string;
  platformLabel?: string | null;
  market: Market;
  marketLabel?: string | null;
  industry: string | null;
  industryLabel?: string | null;
  subcategory?: string | null;
  subcategoryLabel?: string | null;
  benchmarkKey?: string | null;
  campaignType?: string | null;
  currency: string | null;
  reportingPeriod?: string | null;
};

export type AuditPayload = {
  context: AuditContext;
  grade: {
    score: number | null;
    letter: string | null;
    categories: CategoryScore[];
    coverage: number;
    scopeNote: string;
  };
  benchmarks: BenchmarkComparison[];
  findings: AuditFinding[];
  recommendations: AuditRecommendation[];
  dataWarnings: { code: string; message: string; affectedCampaigns?: string[] }[];
  /**
   * Non-blocking consequences of what the configuration left unstated — no
   * industry, no currency. The API requires the report to surface them, and
   * they are the only place a reader learns why a comparison is missing
   * rather than merely that it is.
   */
  configurationNotices?: ConfigurationIssue[];
  reportingPeriod: ReportingPeriod;
  datasetVersion: string;
  scopeNote: string;
  generatedAt: string;
};

export type StoredReport = { tool: string; title: string; result: Analysis; createdAt: string };

const API_URL = process.env.NEXT_PUBLIC_TOOLS_API_URL ?? 'http://localhost:4000';

/* ---------------------------------------------------------------- *
 * Errors
 * ---------------------------------------------------------------- */

/** A per-field rejection from the API. The form renders these against the field. */
export type ConfigurationIssue = { field: string; code: string; message: string };

/**
 * Carries what the UI has to decide between: is this worth a retry button, and
 * does it belong against a field or above the form?
 *
 * `network` means the request never reached the API, so retrying is the right
 * offer. `validation` means the API rejected the selection and retrying the
 * same thing would fail again.
 */
export class ApiError extends Error {
  readonly kind: 'network' | 'http' | 'validation' | 'malformed';
  readonly status: number | null;
  readonly issues: ConfigurationIssue[];

  constructor(
    message: string,
    options: { kind: ApiError['kind']; status?: number | null; issues?: ConfigurationIssue[] },
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = options.kind;
    this.status = options.status ?? null;
    this.issues = options.issues ?? [];
  }

  /** Whether offering "try again" is honest, or just an invitation to fail twice. */
  get retryable(): boolean {
    return this.kind === 'network' || (this.status !== null && this.status >= 500);
  }
}

/**
 * `fetch` rejects on DNS failure, a refused connection and an aborted request,
 * and the browser's own wording for that ("Failed to fetch", "NetworkError
 * when attempting to fetch resource") tells a business owner nothing. Every
 * call site goes through here so the raw string never reaches the screen.
 */
async function request(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new ApiError(
      'The analysis service could not be reached. This is usually a connection problem rather than a problem with your file.',
      { kind: 'network' },
    );
  }
}

/**
 * Read a body that may not be JSON at all.
 *
 * A proxy 502 returns an HTML page, an upload over the size limit can return
 * an empty 413, and `response.json()` on either throws `SyntaxError` before
 * anything has a chance to check the status. Reading the text first keeps the
 * status the thing that decides, and the parse a best effort.
 */
async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return null;
  }
  if (!text.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function issuesFrom(payload: Record<string, unknown> | null): ConfigurationIssue[] {
  const raw = payload?.issues;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): ConfigurationIssue[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const item = entry as Record<string, unknown>;
    const message = typeof item.message === 'string' ? item.message : null;
    if (!message) return [];
    return [{
      field: typeof item.field === 'string' ? item.field : '',
      code: typeof item.code === 'string' ? item.code : '',
      message,
    }];
  });
}

/** Turn a non-OK response into an ApiError, whatever its body turned out to be. */
async function failure(response: Response, fallbackMessage: string): Promise<ApiError> {
  const payload = await readJson(response);
  const issues = issuesFrom(payload);
  if (issues.length > 0) {
    return new ApiError(
      typeof payload?.error === 'string' ? payload.error : 'Some of the selections could not be accepted.',
      { kind: 'validation', status: response.status, issues },
    );
  }
  const stated = typeof payload?.error === 'string' ? payload.error : null;
  if (stated) return new ApiError(stated, { kind: 'http', status: response.status });

  // No readable body. Say what is known — the status — instead of printing the
  // HTML the proxy returned.
  return new ApiError(
    response.status >= 500
      ? `${fallbackMessage} The service answered with an error (${response.status}) and no explanation, which usually means it is temporarily unavailable.`
      : `${fallbackMessage} The service rejected the request (${response.status}).`,
    { kind: 'http', status: response.status },
  );
}

/* ---------------------------------------------------------------- *
 * The configuration registry
 * ---------------------------------------------------------------- */

export type BenchmarkCoverage = 'full' | 'partial' | 'none';

export type MarketOption = {
  id: string;
  label: string;
  description: string | null;
  coverage: BenchmarkCoverage | null;
  unavailableReason: string | null;
};

export type IndustrySubcategoryOption = { id: string; label: string; distinction: string | null };

export type IndustryOption = { id: string; label: string; subcategories: IndustrySubcategoryOption[] };

export type CurrencyOption = { code: string; label: string; symbol: string | null };

export type ToolRegistry = {
  markets: MarketOption[];
  industries: IndustryOption[];
  currencies: CurrencyOption[];
};

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function asRecords(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null);
}

/**
 * The registry is read leniently on key names (`id`/`slug`/`code`) and
 * strictly on content: an entry without both an identifier and a label is
 * dropped rather than rendered as an empty option. A blank `<option>` that
 * submits an unrecognised value is worse than a shorter list.
 */
function normalizeRegistry(payload: Record<string, unknown>): ToolRegistry {
  const markets = asRecords(payload.markets).flatMap((entry): MarketOption[] => {
    const id = str(entry.id) ?? str(entry.slug) ?? str(entry.code);
    const label = str(entry.label) ?? str(entry.name);
    if (!id || !label) return [];
    const coverage = str(entry.coverage);
    return [{
      id,
      label,
      description: str(entry.description),
      coverage: coverage === 'full' || coverage === 'partial' || coverage === 'none' ? coverage : null,
      unavailableReason: str(entry.unavailableReason),
    }];
  });

  const industries = asRecords(payload.industries).flatMap((entry): IndustryOption[] => {
    const id = str(entry.id) ?? str(entry.slug);
    const label = str(entry.label) ?? str(entry.name);
    if (!id || !label) return [];
    const subcategories = asRecords(entry.subcategories).flatMap((sub): IndustrySubcategoryOption[] => {
      const subId = str(sub.id) ?? str(sub.slug);
      const subLabel = str(sub.label) ?? str(sub.name);
      if (!subId || !subLabel) return [];
      return [{ id: subId, label: subLabel, distinction: str(sub.distinction) ?? str(sub.description) }];
    });
    return [{ id, label, subcategories }];
  });

  const currencies = asRecords(payload.currencies).flatMap((entry): CurrencyOption[] => {
    const code = str(entry.code) ?? str(entry.id);
    const label = str(entry.label) ?? str(entry.name);
    if (!code || !label) return [];
    return [{ code, label, symbol: str(entry.symbol) }];
  });

  return { markets, industries, currencies };
}

/**
 * Fetch the one taxonomy.
 *
 * The frontend used to keep its own list of 13 industries and its own market
 * labels. That second copy had already drifted from the backend's, and now
 * that the API rejects an unrecognised selection instead of quietly ignoring
 * it, a stale local list produces either a rejected upload or — worse — a
 * benchmark matched on a slug that no longer means what the label says.
 * So there is no local copy to fall back to: if this fails, the form says so.
 */
export async function fetchRegistry(signal?: AbortSignal): Promise<ToolRegistry> {
  const response = await request(`${API_URL}/api/v1/config`, { signal });
  if (!response.ok) throw await failure(response, 'The list of markets and industries could not be loaded.');

  const payload = await readJson(response);
  if (!payload) {
    throw new ApiError('The list of markets and industries could not be read.', {
      kind: 'malformed',
      status: response.status,
    });
  }

  const registry = normalizeRegistry(payload);
  if (registry.markets.length === 0 || registry.industries.length === 0) {
    throw new ApiError(
      'The list of markets and industries came back empty, so there is nothing to choose from.',
      { kind: 'malformed', status: response.status },
    );
  }
  return registry;
}

export function findIndustryOption(registry: ToolRegistry | null, id: string): IndustryOption | null {
  if (!registry || id === '') return null;
  return registry.industries.find((industry) => industry.id === id) ?? null;
}

/* ---------------------------------------------------------------- *
 * Requests
 * ---------------------------------------------------------------- */

export async function fetchReport(id: string): Promise<StoredReport> {
  const response = await request(`${API_URL}/api/v1/reports/${id}`);
  // The status decides first. A 404 whose body is an HTML page used to throw
  // `SyntaxError` here, so the reader saw a parser message instead of
  // "Report not found".
  if (!response.ok) throw await failure(response, 'This report could not be opened.');

  const payload = await readJson(response);
  if (!payload || typeof payload.result !== 'object' || payload.result === null) {
    throw new ApiError('This report could not be read.', { kind: 'malformed', status: response.status });
  }
  return payload as unknown as StoredReport;
}

export type AnalyzeOptions = {
  market?: string;
  industry?: string | null;
  subcategory?: string | null;
  currency?: string | null;
  reportingPeriod?: string | null;
};

/** The configuration fields, in one place, so the PDF cannot send fewer than the analysis did. */
function appendOptions(body: FormData, options: AnalyzeOptions): void {
  if (options.market) body.append('market', options.market);
  if (options.industry) body.append('industry', options.industry);
  if (options.subcategory) body.append('subcategory', options.subcategory);
  if (options.currency) body.append('currency', options.currency);
  if (options.reportingPeriod) body.append('reportingPeriod', options.reportingPeriod);
}

export async function analyzeReport(
  path: 'google-ads' | 'meta-ads',
  file: File,
  options: AnalyzeOptions = {},
): Promise<Analysis> {
  const body = new FormData();
  body.append('file', file);
  // Nothing in a CSV says which market or industry it belongs to, so the
  // uploader tells us. The server validates both rather than trusting them.
  appendOptions(body, options);

  const response = await request(`${API_URL}/api/v1/${path}/analyze`, { method: 'POST', body });
  if (!response.ok) throw await failure(response, 'The report could not be analyzed.');

  const payload = await readJson(response);
  if (!payload || typeof payload.summary !== 'object' || payload.summary === null) {
    throw new ApiError('The analysis came back in a form this page could not read.', {
      kind: 'malformed',
      status: response.status,
    });
  }
  return payload as unknown as Analysis;
}

/**
 * The PDF of a report that has already been analysed.
 *
 * Two things this must not do, both of which it used to. It must not send the
 * file without the configuration — a Pakistan/dental/PKR analysis downloaded
 * as a Global-US/no-industry/no-currency PDF, so the document contradicted the
 * page it was downloaded from. And it must not re-run the analysis when the
 * result is already stored, because each re-run writes a second 30-day record
 * the user never asked for and never sees.
 *
 * So the stored report is preferred. The fallback re-posts the file WITH the
 * same configuration the analysis used, which is correct but still costs a
 * re-analysis; it exists for reports that were never saved (storage off) and
 * for deployments where the render-by-id route is not live yet.
 */
export async function downloadReportPdf(params: {
  platform: 'google-ads' | 'meta-ads';
  file: File;
  options: AnalyzeOptions;
  reportId?: string | null;
}): Promise<Blob> {
  if (params.reportId) {
    const stored = await request(`${API_URL}/api/v1/reports/${params.reportId}/pdf`);
    if (stored.ok) return await stored.blob();
    // 404/405 means this deployment has no render-by-id route; anything else
    // is a real failure and should not be retried as a fresh analysis.
    if (stored.status !== 404 && stored.status !== 405 && stored.status !== 501) {
      throw await failure(stored, 'The PDF could not be created.');
    }
  }

  const body = new FormData();
  body.append('file', params.file);
  appendOptions(body, params.options);
  const response = await request(`${API_URL}/api/v1/${params.platform}/analyze?format=pdf`, {
    method: 'POST',
    body,
  });
  if (!response.ok) throw await failure(response, 'The PDF could not be created.');
  return await response.blob();
}

export function formatNumber(value: number | null, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

/**
 * A money figure with its unit, or the figure alone when no currency is known.
 *
 * A report read "Avg. CPC 0.9" on a PKR account. Nine-tenths of what? The
 * number is meaningless without the unit, and the unit is on the report's
 * context — it just was not reaching the tile.
 *
 * When the currency is unknown we print the bare number rather than guessing
 * a symbol, and the report states separately that no currency was given.
 */
export function formatMoney(value: number | null, currency: string | null, digits = 2): string {
  const formatted = formatNumber(value, digits);
  if (formatted === '—' || !currency) return formatted;
  return `${currency} ${formatted}`;
}

/* ---------------------------------------------------------------- *
 * Describing a configuration
 * ---------------------------------------------------------------- */

export type ScopeRow = { label: string; value: string };

export function describeReportingPeriod(period: ReportingPeriod | null | undefined): string {
  if (!period || period.source === 'unknown' || !period.label) {
    return 'Unknown — neither the file nor the upload stated one';
  }
  return period.source === 'csv'
    ? `${period.label} (read from the file)`
    : `${period.label} (as stated on upload)`;
}

function marketLabelFor(context: AuditContext): string {
  return context.marketLabel ?? LEGACY_MARKET_LABELS[context.market] ?? context.market;
}

function industryLabelFor(context: AuditContext): string {
  if (context.industryLabel) {
    return context.subcategoryLabel ? `${context.industryLabel} — ${context.subcategoryLabel}` : context.industryLabel;
  }
  if (!context.industry) return 'Not specified';
  // A stored report from before the API sent labels. Rendering the slug is
  // honest; inventing a label from a list that has since changed is not.
  return context.industry.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/**
 * What a set of numbers was computed under, taken from the RESPONSE rather
 * than from the form. The form can be edited after the fact; the response
 * cannot, so it is the only safe source for a label attached to figures.
 */
export function describeAuditScope(audit: AuditPayload): ScopeRow[] {
  return [
    { label: 'Market', value: marketLabelFor(audit.context) },
    { label: 'Industry', value: industryLabelFor(audit.context) },
    {
      label: 'Currency',
      value: audit.context.currency ?? 'Unspecified — cost figures are shown as your file reports them',
    },
    { label: 'Reporting period', value: describeReportingPeriod(audit.reportingPeriod) },
  ];
}

export type Selection = {
  market: string;
  industry: string;
  subcategory: string;
  currency: string;
  reportingPeriod: string;
};

/** The same four rows, for the selection the user is about to submit. */
export function describeSelection(selection: Selection, registry: ToolRegistry | null): ScopeRow[] {
  const market = registry?.markets.find((entry) => entry.id === selection.market);
  const industry = findIndustryOption(registry, selection.industry);
  const subcategory = industry?.subcategories.find((entry) => entry.id === selection.subcategory) ?? null;
  const currency = registry?.currencies.find((entry) => entry.code === selection.currency);

  const industryValue = !industry
    ? 'Not specified — only broader cross-industry benchmarks can be matched'
    : subcategory
      ? `${industry.label} — ${subcategory.label}`
      : industry.subcategories.length > 0
        ? `${industry.label} — a type still needs to be chosen`
        : industry.label;

  return [
    { label: 'Market', value: market?.label ?? selection.market },
    { label: 'Industry', value: industryValue },
    {
      label: 'Currency',
      value: currency
        ? `${currency.code} — ${currency.label}`
        : 'Not specified — cost figures will be shown as your file reports them, uncompared',
    },
    {
      label: 'Reporting period',
      value:
        selection.reportingPeriod.trim() !== ''
          ? selection.reportingPeriod.trim()
          : 'Not stated — read from the file if it contains dates, otherwise reported as unknown',
    },
  ];
}
