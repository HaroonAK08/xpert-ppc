import { parse } from 'csv-parse/sync';
import { CURRENCY_DEFINITIONS, isKnownCurrency } from '../config';

/**
 * A COLUMN in the uploaded export — not a calculated metric. Named apart from
 * the contract's `MetricKey` (ctr, cpc, roas…) because the two were colliding
 * on import and meant entirely different things.
 */
export type ReportColumn =
  | 'campaign'
  | 'adSet'
  | 'ad'
  | 'impressions'
  | 'clicks'
  | 'cost'
  | 'conversions'
  | 'conversionValue'
  | 'reach'
  | 'frequency';

export type ColumnMap = Partial<Record<ReportColumn, string>>;

export type CampaignRow = {
  name: string;
  adSet: string | null;
  ad: string | null;
  impressions: number | null;
  reach: number | null;
  clicks: number | null;
  cost: number | null;
  conversions: number | null;
  conversionValue: number | null;
  /**
   * Optional because it is an AVERAGE, not a count. It is carried per row so a
   * detected `frequency` column is no longer detected and then thrown away, but
   * it must never be summed: adding the frequency of three ad sets produces a
   * number with no meaning. Optional in the type so nothing that builds a
   * CampaignRow by hand has to know about it.
   */
  frequency?: number | null;
};

/**
 * A structural problem with the FILE, as opposed to a problem with the account.
 *
 * Parsing cannot repair any of these — it can only refuse to present them as
 * fact. Every code here is something the caller can say out loud to the user.
 * The names deliberately line up with `contracts/audit.ts`'s `DATA_WARNINGS`
 * where an equivalent already exists (`totals_row_dropped`,
 * `invalid_numeric_values`) so the orchestrator can pass them straight through.
 */
export type ParseIssueCode =
  | 'totals_row_dropped'
  | 'preamble_skipped'
  | 'duplicate_header'
  | 'ambiguous_number'
  | 'invalid_numeric_values'
  | 'clicks_exceed_impressions'
  | 'conversions_exceed_clicks'
  | 'negative_counts'
  | 'currency_conflict'
  | 'encoding_suspect';

export type ParseIssue = {
  code: ParseIssueCode;
  message: string;
  /** Campaign names the issue applies to, when it applies to specific rows. */
  campaigns?: string[];
  /** How many rows or cells were affected, when a count is the point. */
  count?: number;
};

export type ParsedReport = {
  rows: CampaignRow[];
  columns: ColumnMap;
  recognized: ReportColumn[];
  missing: ReportColumn[];
  /** The span the file covers, when the file says. Null means it did not say. */
  reportingPeriod: DetectedPeriod;
  /**
   * The ISO currency code the EXPORT states, or null when it does not state
   * one. Never inferred from the market, and never guessed from an ambiguous
   * symbol — `$` is four currencies and `Rs` is three. Null means "ask".
   */
  detectedCurrency: string | null;
  /** Structural problems the caller should disclose. Never silently dropped. */
  issues: ParseIssue[];
  /** How many totals rows were removed, so the caller can say so. */
  totalsRowsDropped: number;
  /** The names of those rows, for the same reason. */
  droppedTotalsRows: string[];
  /** Which delimiter the file turned out to use. */
  delimiter: string;
  /** The header row as it was actually read, after any preamble was skipped. */
  headers: string[];
  /** Lines above the header row (report title, date range), when present. */
  preamble: string[];
  /** Data rows seen before totals and blanks were removed. */
  rowCount: number;
};

/** An ISO date range read out of the export itself. */
export type DetectedPeriod = { start: string; end: string } | null;

export type ParseOptions = {
  /** Cap on data rows. Exceeding it is an error, not a truncation. */
  maxRows?: number;
  /** Cap on raw file size in bytes, checked before any parsing happens. */
  maxBytes?: number;
  /** Force a delimiter instead of sniffing one. */
  delimiter?: string;
};

/**
 * Row and byte caps.
 *
 * Measured: a 5 MB CSV is ~109,000 rows and blocks the event loop for ~570 ms
 * inside `csv-parse`, and a 60,000-campaign account serialises to an 18.9 MB
 * JSON document — past MongoDB's 16 MB limit, so the save fails after the user
 * has already been shown a report. Failing at the door with a sentence that
 * explains the limit is better than succeeding into a silent data loss.
 */
export const DEFAULT_MAX_ROWS = 20000;
export const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

const HEADERS: Record<ReportColumn, string[]> = {
  campaign: ['campaign', 'campaign name', 'campaign name (informational only)'],
  adSet: ['ad set name', 'ad set', 'ad group', 'ad group name', 'ad set id'],
  ad: ['ad name', 'ad'],
  impressions: ['impressions', 'impr.', 'impr', 'impressions (all)'],
  clicks: ['clicks', 'link clicks', 'clicks (all)', 'unique link clicks', 'outbound clicks'],
  cost: ['cost', 'spend', 'amount spent', 'amount spent (usd)', 'cost (usd)', 'total spend'],
  conversions: [
    'conversions',
    'results',
    'conv.',
    'all conv.',
    'all conversions',
    'purchases',
    'website purchases',
  ],
  conversionValue: [
    'conversion value',
    'conv. value',
    'all conv. value',
    'purchases conversion value',
    'website purchases conversion value',
    'website purchase roas conversion value',
    'total conversion value',
    'purchase conversion value',
  ],
  reach: ['reach'],
  frequency: ['frequency'],
};

/**
 * Columns that carry dates. Kept apart from HEADERS because these are not
 * metrics: a file without a date column is not missing a number, it simply did
 * not state its period.
 */
const DATE_HEADERS = {
  start: ['reporting starts', 'reporting start', 'start date'],
  end: ['reporting ends', 'reporting end', 'end date'],
  single: ['day', 'date', 'week', 'month', 'date range'],
};

/** Not a metric, so not a ReportColumn — but it is the file stating its currency. */
const CURRENCY_HEADERS = ['currency', 'currency code', 'account currency'];

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function calendarDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  // Rejects Feb 30 and friends, which `Date` would happily roll forward.
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * An ISO date for a cell, or null if the cell is not an unambiguous date.
 *
 * Deliberately strict. `03/04/2026` is March 4th to an American and April 3rd
 * to nearly everyone else; picking one would state a fact we do not have. Only
 * year-first dates and spelled-out months are read, and anything else leaves
 * the reporting period unknown — which is a reportable answer.
 */
export function isoDate(value: string | undefined): string | null {
  if (value === undefined) return null;
  const text = value.trim();
  if (text === '') return null;

  const ordered = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
  if (ordered) return calendarDate(Number(ordered[1]), Number(ordered[2]), Number(ordered[3]));

  const named = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
  if (named) {
    const month = MONTHS.indexOf(named[1]!.slice(0, 3).toLowerCase()) + 1;
    if (month === 0) return null;
    return calendarDate(Number(named[3]), month, Number(named[2]));
  }

  return null;
}

/**
 * Two dates out of one string, e.g. `Jan 1, 2026-Jan 31, 2026`.
 *
 * Google Ads writes its range this way in the preamble of every unmodified
 * download, and in a `Date range` cell when the report is segmented that way.
 * `isoDate` refuses it — correctly, since it is not a date — so the range was
 * being thrown away and every report said its period was unknown.
 *
 * The split point is found by trying each separator position and keeping the
 * one where BOTH halves parse as unambiguous dates. That is why `2026-01-01 -
 * 2026-01-31` works despite containing five hyphens: only one split leaves two
 * real dates. Anything that does not resolve cleanly stays null.
 */
export function detectDateRange(value: string | undefined): DetectedPeriod {
  if (value === undefined) return null;
  const text = value.trim();
  if (text === '') return null;

  const separators = /\s+to\s+|\s*[–—]\s*|\s*-\s*/gi;
  const positions: { index: number; length: number }[] = [];
  for (const match of text.matchAll(separators)) {
    positions.push({ index: match.index ?? 0, length: match[0].length });
  }

  for (const { index, length } of positions) {
    const start = isoDate(text.slice(0, index));
    const end = isoDate(text.slice(index + length));
    if (start && end && start <= end) return { start, end };
  }
  return null;
}

/**
 * The earliest and latest date the export mentions.
 *
 * Returns null the moment there is nothing to read. No default range, no "last
 * 30 days" assumption — an invented period would be quoted back as fact in
 * every finding that mentions time.
 */
export function detectReportingPeriod(records: Record<string, string>[], headers: string[]): DetectedPeriod {
  const available = new Map<string, string>();
  for (const header of headers) {
    const key = normalize(header);
    if (!available.has(key)) available.set(key, header);
  }
  const columns = [DATE_HEADERS.start, DATE_HEADERS.end, DATE_HEADERS.single]
    .map((aliases) => aliases.map((alias) => available.get(alias)).find((header) => header !== undefined))
    .filter((header): header is string => header !== undefined);
  if (columns.length === 0) return null;

  const dates: string[] = [];
  for (const row of records) {
    for (const column of columns) {
      const parsed = isoDate(row[column]);
      if (parsed) {
        dates.push(parsed);
        continue;
      }
      // A single cell can hold the whole range when the export is not segmented
      // by day. Both ends count towards the span.
      const range = detectDateRange(row[column]);
      if (range) dates.push(range.start, range.end);
    }
  }
  if (dates.length === 0) return null;

  dates.sort();
  return { start: dates[0]!, end: dates[dates.length - 1]! };
}

function normalize(header: string): string {
  return String(header ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * `Amount spent (PKR)` → `amount spent`.
 *
 * Every real Meta export suffixes its cost column with the account currency and
 * Google suffixes several of its own, so the alias lists could never keep up —
 * hard-coding `cost (usd)` meant a PKR account's cost column was not recognised
 * at all, which also suppressed the `missing_cost` warning because the column
 * "existed". Stripping the trailing parenthetical generically also picks up
 * `Clicks (all)`, `Conversions (by conv. time)` and
 * `Campaign name (informational only)` for free.
 */
function withoutSuffix(header: string): string {
  return header.replace(/\s*\([^()]*\)\s*$/, '').trim();
}

/** Google and Meta exports quote headers differently and add currency suffixes. */
export function detectColumns(headers: string[]): ColumnMap {
  const indexes = detectColumnIndexes(headers);
  const found: ColumnMap = {};
  for (const [metric, index] of Object.entries(indexes) as [ReportColumn, number][]) {
    found[metric] = headers[index];
  }
  return found;
}

/**
 * Column positions, not column names.
 *
 * Positions are what the row reader actually needs: a file with two columns
 * both called `Conversions` cannot be addressed by name at all, and a file
 * whose header row is shorter or longer than its data rows cannot be addressed
 * by the shape of a data row — which is exactly the bug this replaces, where
 * `Object.keys(records[0])` let ONE ragged line delete Clicks, Cost and
 * Conversions from the whole report and then report them as missing.
 *
 * Exact alias matches win over suffix-stripped ones so that a Meta export
 * carrying both `Link clicks` and `Clicks (all)` keeps the link clicks, which
 * is the number an advertiser means.
 */
function detectColumnIndexes(headers: string[]): Partial<Record<ReportColumn, number>> {
  const exact = headers.map(normalize);
  const stripped = exact.map(withoutSuffix);
  const used = new Set<number>();
  const found: Partial<Record<ReportColumn, number>> = {};

  for (const [metric, aliases] of Object.entries(HEADERS) as [ReportColumn, string[]][]) {
    let index = -1;
    for (const pass of [exact, stripped]) {
      for (const alias of aliases) {
        index = pass.findIndex((header, position) => header === alias && !used.has(position));
        if (index !== -1) break;
      }
      if (index !== -1) break;
    }
    if (index !== -1) {
      found[metric] = index;
      used.add(index);
    }
  }
  return found;
}

/* ------------------------------------------------------------------ *
 * Numbers
 * ------------------------------------------------------------------ */

/**
 * Which separator a column uses for its decimal point.
 *
 * `unknown` is not a synonym for `us`. It means the column gave no evidence
 * either way, and a value that is only readable once you know the convention
 * (`1.234` — one thousand two hundred and thirty-four, or one point two three
 * four?) stays unreadable rather than becoming a confident wrong number. The
 * old `replace(/,/g,'')` turned `1.234,56` into `1.23456` and `5.000,00` into
 * `5`: a 1000× error with no outward sign.
 */
export type NumberFormat = 'us' | 'european' | 'unknown';

export type NumericCell = {
  value: number | null;
  /** `blank` = nothing there. `unreadable` = something there we will not guess at. */
  status: 'ok' | 'blank' | 'ambiguous' | 'unreadable';
  /** ISO code or unambiguous symbol found attached to the number, if any. */
  currency: string | null;
};

/**
 * Cells that mean "no measurement". Everything else that fails to parse is an
 * unreadable cell, which is a different and reportable thing: a literal `0` is
 * a measurement of zero and must survive as 0.
 */
const NULL_TOKENS = new Set([
  '',
  '-',
  '--',
  '---',
  '—',
  '–',
  'n/a',
  'n.a.',
  'na',
  'none',
  'null',
  'not set',
  '(not set)',
  '(none)',
  '--%',
  '-%',
]);

/**
 * Currency tokens, longest first so `Rs` is consumed before `R` and `CA$`
 * before `$`. Built from the config registry so there is no second list of
 * currencies to drift from `config/currencies.ts`.
 */
const AMBIGUOUS_CURRENCY_SYMBOLS = new Set(['$', 'RS', 'RS.', 'R', '\u20a8', 'KR']);

const CURRENCY_TOKENS: { token: string; code: string | null }[] = (() => {
  const tokens = new Map<string, string | null>();
  const add = (token: string, code: string | null) => {
    const key = token.trim();
    if (key === '' || tokens.has(key)) return;
    tokens.set(key, AMBIGUOUS_CURRENCY_SYMBOLS.has(key.toUpperCase()) ? null : code);
  };

  for (const currency of CURRENCY_DEFINITIONS) {
    add(currency.code, currency.code);
    add(currency.symbol, currency.code);
  }
  // Spellings the registry does not carry as symbols but exports do write.
  for (const token of ['Rs.', '\u20a8', 'US$', 'PKR.']) add(token, null);

  return [...tokens.entries()]
    .map(([token, code]) => ({ token, code }))
    .sort((a, b) => b.token.length - a.token.length);
})();

function stripCurrency(text: string): { rest: string; code: string | null; sawCurrency: boolean } {
  let rest = text;
  let code: string | null = null;
  let sawCurrency = false;

  for (const { token, code: tokenCode } of CURRENCY_TOKENS) {
    const lead = rest.toUpperCase().startsWith(token.toUpperCase());
    const trail = rest.toUpperCase().endsWith(token.toUpperCase()) && /\d/.test(rest);
    if (!lead && !trail) continue;
    // A trailing match must not eat the digits themselves, e.g. a bare `500`.
    if (lead) rest = rest.slice(token.length);
    else rest = rest.slice(0, rest.length - token.length);
    rest = rest.trim();
    sawCurrency = true;
    if (tokenCode && isKnownCurrency(tokenCode)) code = tokenCode;
    break;
  }
  return { rest, code, sawCurrency };
}

/** The `[0-9.,]` core of a cell, with currency, percent and spacing removed. */
function numericCore(raw: string | undefined): { core: string; negative: boolean; currency: string | null } | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (NULL_TOKENS.has(trimmed.toLowerCase())) return null;

  let text = trimmed;
  let negative = false;

  // Accounting negatives: `(1,234)` is −1234 everywhere a finance export is
  // written, and a negative cost is real (a credit, a refund, a clawback).
  // Reading it as null threw the money away; reading it as 1234 would invert
  // the sign of a refund.
  const parens = /^\((.*)\)$/.exec(text);
  if (parens) {
    negative = true;
    text = parens[1]!.trim();
  }

  const { rest, code } = stripCurrency(text);
  text = rest;

  text = text.replace(/%/g, '');
  // NBSP, narrow NBSP, thin space and the apostrophe are all real thousands
  // separators in the wild (fr-FR, de-CH).
  text = text.replace(/[\s   '’]/g, '');

  if (text.startsWith('+')) text = text.slice(1);
  if (text.startsWith('-')) {
    negative = !negative;
    text = text.slice(1);
  }

  if (text === '') return null;
  return { core: text, negative, currency: code };
}

type Shape =
  | { kind: 'decimal-comma'; normalized: string }
  | { kind: 'decimal-dot'; normalized: string }
  | { kind: 'group-comma'; normalized: string }
  | { kind: 'group-dot'; normalized: string }
  | { kind: 'neutral'; normalized: string }
  | { kind: 'ambiguous'; normalized: null }
  | { kind: 'unreadable'; normalized: null };

/**
 * What a single value says about itself.
 *
 * Most values are self-describing: `1.234,56` can only be European and
 * `1,234.56` can only be US, because the LAST separator is the decimal point in
 * both conventions. `1,234` is US grouping (three digits after the comma) and
 * `1234,56` can only be a European decimal (two digits, which is not a valid
 * group). The one genuinely undecidable shape is a single dot followed by
 * exactly three digits — `1.234` — and that one is deferred to the column.
 */
function shapeOf(core: string): Shape {
  if (!/^[\d.,]+$/.test(core)) return { kind: 'unreadable', normalized: null };

  const lastComma = core.lastIndexOf(',');
  const lastDot = core.lastIndexOf('.');

  if (lastComma !== -1 && lastDot !== -1) {
    return lastComma > lastDot
      ? { kind: 'decimal-comma', normalized: core.replace(/\./g, '').replace(/,/g, '.') }
      : { kind: 'decimal-dot', normalized: core.replace(/,/g, '') };
  }

  if (lastComma !== -1) {
    // Western grouping, and the Indian lakh/crore grouping used across the
    // Pakistan and India markets: `12,34,567`.
    if (/^\d{1,3}(,\d{3})+$/.test(core) || /^\d{1,2}(,\d{2})+,\d{3}$/.test(core)) {
      return { kind: 'group-comma', normalized: core.replace(/,/g, '') };
    }
    return { kind: 'decimal-comma', normalized: core.replace(/,/g, '.') };
  }

  if (lastDot !== -1) {
    if (/^\d{1,3}(\.\d{3})+$/.test(core)) {
      // Two or more groups cannot be a decimal — no convention writes 1.234.567
      // as a number with two decimal points.
      if ((core.match(/\./g) ?? []).length > 1) return { kind: 'group-dot', normalized: core.replace(/\./g, '') };
      return { kind: 'ambiguous', normalized: null };
    }
    return { kind: 'decimal-dot', normalized: core };
  }

  return { kind: 'neutral', normalized: core };
}

/**
 * The convention a column uses, decided by its own contents.
 *
 * One unambiguous European value anywhere in the column resolves every
 * ambiguous one in it. A column that never commits stays `unknown`, and a
 * column that contradicts itself also stays `unknown` — a file with both
 * `1.234,56` and `1,234.56` in one column has a problem no parser can settle.
 */
export function detectNumberFormat(values: readonly (string | undefined)[]): NumberFormat {
  let european = false;
  let us = false;
  for (const value of values) {
    const parsed = numericCore(value);
    if (!parsed) continue;
    const shape = shapeOf(parsed.core);
    if (shape.kind === 'decimal-comma' || shape.kind === 'group-dot') european = true;
    else if (shape.kind === 'decimal-dot' || shape.kind === 'group-comma') us = true;
  }
  if (european && !us) return 'european';
  if (us && !european) return 'us';
  return 'unknown';
}

/**
 * One cell, read honestly.
 *
 * The null/zero boundary is deliberate and unchanged: empty, `--`, `-`, `—`,
 * `N/A` and anything unreadable are null, and only a literal `0`/`0.00` is 0.
 * A missing conversions column must not tell someone their conversions fell to
 * zero.
 *
 * `0x10`, `0b11` and `1e5` are rejected. `Number()` reads them as 16, 3 and
 * 100000; no ads platform has ever exported a number in any of those forms, so
 * every occurrence is a corrupt or mislabelled cell, and silently turning
 * someone's campaign named cell into 16 is worse than saying it was unreadable.
 */
export function parseNumericCell(raw: string | undefined, format: NumberFormat = 'unknown'): NumericCell {
  const parsed = numericCore(raw);
  if (!parsed) return { value: null, status: 'blank', currency: null };

  const shape = shapeOf(parsed.core);
  let normalized = shape.normalized;

  if (shape.kind === 'ambiguous') {
    if (format === 'european') normalized = parsed.core.replace(/\./g, '');
    else if (format === 'us') normalized = parsed.core;
    else return { value: null, status: 'ambiguous', currency: parsed.currency };
  }

  if (normalized === null) return { value: null, status: 'unreadable', currency: parsed.currency };

  const value = Number(normalized);
  if (!Number.isFinite(value)) return { value: null, status: 'unreadable', currency: parsed.currency };
  // `-0` is a sign on nothing; normalising it keeps `0` comparable downstream.
  const signed = parsed.negative && value !== 0 ? -value : value;
  return { value: signed, status: 'ok', currency: parsed.currency };
}

/* ------------------------------------------------------------------ *
 * Totals rows
 * ------------------------------------------------------------------ */

/**
 * The totals row Google Ads actually writes.
 *
 * `/^total$/i` matched the bare word and nothing else, so `Total: account` —
 * the spelling in every unmodified Google Ads download — survived as a campaign
 * and DOUBLED every headline number in the report. Impressions read 36,000 for
 * an 18,000 account; clicks 1,160 for 580; cost 1,300 for 650. Ratios came out
 * right because both sides doubled, which is what let it live this long, and
 * the phantom "Total: account" campaign then held 50% of spend and tripped the
 * spend-concentration rule on every single account.
 *
 * The separator is required. A gym genuinely called "Total Fitness" is a
 * campaign, not a summary line, and must survive.
 */
const TOTALS_NAME = /^(?:grand\s+)?totals?(?:\s*[:\-–—]\s*\S.*|\s+for\s+\S.*)?$/i;

function isTotalsName(name: string): boolean {
  return TOTALS_NAME.test(name.trim());
}

const SUM_FIELDS = ['impressions', 'clicks', 'cost', 'conversions', 'conversionValue'] as const;

/**
 * A row whose numbers are the sum of all the other rows is a totals row,
 * whatever it is called.
 *
 * This is the backstop for spellings the pattern does not know — a localised
 * export, an "Account total", a hand-edited sheet. It is deliberately hard to
 * trigger: at least three rows, at least two metrics that agree exactly on
 * every row, and non-zero sums. A two-row file where one campaign happens to
 * equal the other is not enough to delete anybody's data.
 */
function indexOfSummingRow(rows: CampaignRow[]): number {
  if (rows.length < 3) return -1;

  for (let candidate = 0; candidate < rows.length; candidate += 1) {
    let agreeing = 0;
    let contradicted = false;

    for (const field of SUM_FIELDS) {
      const value = rows[candidate]![field];
      if (value === null || value === undefined) continue;
      let total = 0;
      let complete = true;
      for (let other = 0; other < rows.length; other += 1) {
        if (other === candidate) continue;
        const otherValue = rows[other]![field];
        if (otherValue === null || otherValue === undefined) {
          complete = false;
          break;
        }
        total += otherValue;
      }
      if (!complete || total === 0) continue;
      if (Math.abs(total - value) <= Math.abs(total) * 1e-9) agreeing += 1;
      else contradicted = true;
    }

    if (agreeing >= 2 && !contradicted) return candidate;
  }
  return -1;
}

/* ------------------------------------------------------------------ *
 * File shape
 * ------------------------------------------------------------------ */

const DELIMITERS = [',', ';', '\t', '|'];

const PREAMBLE_SCAN_LIMIT = 5;

/**
 * Which character separates the fields.
 *
 * Excel on a European locale writes semicolons by default and several analytics
 * tools export tabs. Both were read as a single-column file, which produced the
 * "No campaign column found" error — an answer that was not merely unhelpful
 * but untrue, since the file plainly had one.
 *
 * Sniffing is done by actually parsing a sample with each candidate rather than
 * counting characters, so a comma inside a quoted campaign name cannot vote.
 */
function sniffDelimiter(csv: string): string {
  const sample = csv.split('\n').slice(0, 20).join('\n');
  let best = ',';
  let bestScore = 0;

  for (const delimiter of DELIMITERS) {
    try {
      const rows = parse(sample, {
        delimiter,
        columns: false,
        skip_empty_lines: true,
        bom: true,
        relax_column_count: true,
        relax_quotes: true,
        trim: true,
      }) as string[][];
      // Width alone ties on `Campaign;Cost` + `A;1.234,56`, where the comma
      // also splits two fields — out of the European decimal, not the file's
      // structure. Finding a campaign column is the decisive evidence.
      const width = rows.reduce((widest, row) => Math.max(widest, row.length), 0);
      const usable = rows.slice(0, PREAMBLE_SCAN_LIMIT).some((row) => detectColumnIndexes(row).campaign !== undefined);
      const score = width + (usable ? 1000 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = delimiter;
      }
    } catch {
      // Not this delimiter; a parse failure is itself the answer.
    }
  }
  return best;
}

/**
 * Where the header row actually is.
 *
 * An unmodified Google Ads download begins with a title line and a date-range
 * line before the header. `columns: true` ate the title as the header, so every
 * real export was rejected with "No campaign column found. Export the report
 * with a Campaign column and try again." — telling the user to do the thing
 * they had already done.
 */
function findHeaderRow(rows: string[][]): number {
  const limit = Math.min(rows.length, PREAMBLE_SCAN_LIMIT);
  for (let index = 0; index < limit; index += 1) {
    if (detectColumnIndexes(rows[index]!).campaign !== undefined) return index;
  }
  return 0;
}

export function parseReport(csv: string, options: ParseOptions = {}): ParsedReport {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const issues: ParseIssue[] = [];

  // Checked before parsing, because the point of the cap is to not spend 570 ms
  // of the event loop discovering the file is too big.
  if (Buffer.byteLength(csv, 'utf8') > maxBytes) {
    throw new ReportError(
      `This file is larger than ${Math.round(maxBytes / (1024 * 1024))} MB. Export a campaign-level report (not a day-by-day or keyword-level one) and upload that instead.`,
    );
  }

  // A UTF-16 file read as UTF-8 arrives riddled with NULs. Nothing downstream
  // can recover from that, and the old failure mode was the misleading
  // "No campaign column found".
  if (csv.includes('\u0000')) {
    throw new ReportError(
      'This file is not UTF-8 text — it looks like a UTF-16 export. Re-save it as "CSV UTF-8" from Excel or Google Sheets and upload it again.',
    );
  }

  const delimiter = options.delimiter ?? sniffDelimiter(csv);

  const rawRows = parse(csv, {
    delimiter,
    columns: false,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
    trim: true,
  }) as string[][];

  if (rawRows.length === 0) {
    throw new ReportError('The file has headers but no data rows.');
  }

  const headerIndex = findHeaderRow(rawRows);
  const headers = rawRows[headerIndex]!;
  const preamble = rawRows
    .slice(0, headerIndex)
    .map((cells) => cells.join(' ').trim())
    .filter((line) => line !== '');
  const dataRows = rawRows.slice(headerIndex + 1);

  if (dataRows.length === 0) {
    throw new ReportError('The file has headers but no data rows.');
  }

  if (preamble.length > 0) {
    issues.push({
      code: 'preamble_skipped',
      message: `Skipped ${preamble.length} line(s) above the header row: ${preamble.map((line) => JSON.stringify(line)).join(', ')}.`,
      count: preamble.length,
    });
  }

  if (dataRows.length > maxRows) {
    throw new ReportError(
      `This export has ${dataRows.length.toLocaleString('en-US')} rows, above the ${maxRows.toLocaleString('en-US')}-row limit. Export a campaign-level summary rather than a row per day, keyword or ad, and upload that.`,
    );
  }

  const indexes = detectColumnIndexes(headers);
  if (indexes.campaign === undefined) {
    const seen = headers.filter((header) => header.trim() !== '').map((header) => JSON.stringify(header));
    const sawHeaders = seen.length > 0 ? ` The header row read: ${seen.join(', ')}.` : '';
    throw new ReportError(
      `No campaign column found.${sawHeaders} Export the report with a Campaign column and try again.`,
    );
  }

  // Last-wins used to happen silently, through `Object.keys`. First wins now,
  // because the first occurrence is the one the export's own header order
  // describes — but either choice can be wrong, so the collision is reported
  // rather than resolved quietly.
  const duplicated = [...new Set(headers.map(normalize).filter((header, index, all) => header !== '' && all.indexOf(header) !== index))];
  if (duplicated.length > 0) {
    issues.push({
      code: 'duplicate_header',
      message: `The header row repeats ${duplicated.map((header) => JSON.stringify(header)).join(', ')}. The first column with each name was used.`,
      count: duplicated.length,
    });
  }

  const columns: ColumnMap = {};
  for (const [metric, index] of Object.entries(indexes) as [ReportColumn, number][]) {
    columns[metric] = headers[index];
  }

  const campaignIndex = indexes.campaign;
  const cell = (row: string[], index: number | undefined): string | undefined =>
    index === undefined ? undefined : row[index];

  // Per column, because one file can hold a European cost column and a plain
  // integer impressions column, and the file-wide fallback resolves a column
  // that gives no evidence of its own.
  const numericColumns = ['impressions', 'reach', 'clicks', 'cost', 'conversions', 'conversionValue', 'frequency'] as const;
  const everyNumericValue: (string | undefined)[] = [];
  const formats = {} as Record<(typeof numericColumns)[number], NumberFormat>;
  for (const metric of numericColumns) {
    const index = indexes[metric];
    const values = index === undefined ? [] : dataRows.map((row) => row[index]);
    everyNumericValue.push(...values);
    formats[metric] = detectNumberFormat(values);
  }
  const fileFormat = detectNumberFormat(everyNumericValue);
  const formatFor = (metric: (typeof numericColumns)[number]): NumberFormat =>
    formats[metric] === 'unknown' ? fileFormat : formats[metric];

  const currencyCodes = new Set<string>();
  let unreadable = 0;
  let ambiguous = 0;

  const read = (row: string[], metric: (typeof numericColumns)[number], collectCurrency: boolean): number | null => {
    const result = parseNumericCell(cell(row, indexes[metric]), formatFor(metric));
    if (result.status === 'unreadable') unreadable += 1;
    if (result.status === 'ambiguous') ambiguous += 1;
    if (collectCurrency && result.currency) currencyCodes.add(result.currency);
    return result.value;
  };

  const droppedTotalsRows: string[] = [];
  const kept: CampaignRow[] = [];

  for (const row of dataRows) {
    const name = (cell(row, campaignIndex) ?? '').trim();
    const parsed: CampaignRow = {
      name,
      adSet: cell(row, indexes.adSet)?.trim() || null,
      ad: cell(row, indexes.ad)?.trim() || null,
      impressions: read(row, 'impressions', false),
      reach: read(row, 'reach', false),
      clicks: read(row, 'clicks', false),
      cost: read(row, 'cost', true),
      conversions: read(row, 'conversions', false),
      conversionValue: read(row, 'conversionValue', true),
      frequency: read(row, 'frequency', false),
    };

    if (name === '' || name === '--') {
      // An unnamed row carrying numbers is the summary line with its label
      // dropped; an unnamed row carrying nothing is just padding at the end of
      // the file. Only the first is worth reporting.
      const carriesNumbers = SUM_FIELDS.some((field) => parsed[field] !== null);
      if (carriesNumbers) droppedTotalsRows.push('(unnamed row)');
      continue;
    }

    if (isTotalsName(name)) {
      droppedTotalsRows.push(name);
      continue;
    }

    kept.push(parsed);
  }

  const summing = indexOfSummingRow(kept);
  if (summing !== -1) {
    droppedTotalsRows.push(kept[summing]!.name);
    kept.splice(summing, 1);
  }

  if (droppedTotalsRows.length > 0) {
    issues.push({
      code: 'totals_row_dropped',
      message: `Removed ${droppedTotalsRows.length} totals row(s) so the account is not counted twice: ${droppedTotalsRows.map((name) => JSON.stringify(name)).join(', ')}.`,
      campaigns: droppedTotalsRows,
      count: droppedTotalsRows.length,
    });
  }

  if (kept.length === 0) {
    throw new ReportError('Every row was empty or a totals row. Upload the campaign breakdown.');
  }

  if (unreadable > 0) {
    issues.push({
      code: 'invalid_numeric_values',
      message: `${unreadable} cell(s) held something that is not a number and were left blank rather than guessed at.`,
      count: unreadable,
    });
  }
  if (ambiguous > 0) {
    issues.push({
      code: 'ambiguous_number',
      message: `${ambiguous} cell(s) such as "1.234" could be either one thousand or one point two three four, and the file gives no way to tell. They were left blank rather than reported wrongly.`,
      count: ambiguous,
    });
  }

  // Impossible data. These numbers cannot be fixed here — but presenting a
  // 5,000% click-through rate as a finding, and benchmarking it, states a fact
  // about an account that is really a fact about a broken export.
  const impossibleClicks = kept
    .filter((row) => row.clicks !== null && row.impressions !== null && row.clicks > row.impressions)
    .map((row) => row.name);
  if (impossibleClicks.length > 0) {
    issues.push({
      code: 'clicks_exceed_impressions',
      message: 'Some rows record more clicks than impressions, which cannot happen. The export is wrong, segmented across columns that do not line up, or mis-mapped — the click-through rates for these campaigns are not real.',
      campaigns: impossibleClicks,
      count: impossibleClicks.length,
    });
  }

  const impossibleConversions = kept
    .filter((row) => row.conversions !== null && row.clicks !== null && row.conversions > row.clicks)
    .map((row) => row.name);
  if (impossibleConversions.length > 0) {
    issues.push({
      code: 'conversions_exceed_clicks',
      message: 'Some rows record more conversions than clicks. That happens with view-through or cross-device conversions, and it also happens when the wrong column was exported — either way the conversion rate for these campaigns cannot be read as a percentage of clicks.',
      campaigns: impossibleConversions,
      count: impossibleConversions.length,
    });
  }

  const negatives = kept
    .filter((row) => [row.impressions, row.clicks, row.conversions].some((value) => value !== null && value < 0))
    .map((row) => row.name);
  if (negatives.length > 0) {
    issues.push({
      code: 'negative_counts',
      message: 'Some rows record a negative number of impressions, clicks or conversions. A count cannot be negative; the value was kept as written rather than silently corrected.',
      campaigns: negatives,
      count: negatives.length,
    });
  }

  // The export's own statement of its currency, in order of how explicit it is.
  const currencyColumnIndex = headers.findIndex((header) => CURRENCY_HEADERS.includes(normalize(header)));
  if (currencyColumnIndex !== -1) {
    for (const row of dataRows) {
      const stated = (row[currencyColumnIndex] ?? '').trim().toUpperCase();
      if (stated !== '' && isKnownCurrency(stated)) currencyCodes.add(stated);
    }
  }
  for (const metric of ['cost', 'conversionValue'] as const) {
    const header = columns[metric];
    const suffix = header ? /\(([A-Za-z]{3})\)\s*$/.exec(header) : null;
    if (suffix && isKnownCurrency(suffix[1]!)) currencyCodes.add(suffix[1]!.toUpperCase());
  }

  let detectedCurrency: string | null = null;
  if (currencyCodes.size === 1) {
    detectedCurrency = [...currencyCodes][0]!;
  } else if (currencyCodes.size > 1) {
    issues.push({
      code: 'currency_conflict',
      message: `The export names more than one currency (${[...currencyCodes].sort().join(', ')}), so the money columns cannot be read as one unit.`,
    });
  }

  if (csv.includes('�')) {
    issues.push({
      code: 'encoding_suspect',
      message: 'Some characters could not be decoded, which usually means the file was saved in a legacy encoding rather than UTF-8. Campaign names may be garbled; the numbers are unaffected.',
    });
  }

  const recognized = Object.keys(columns) as ReportColumn[];
  const missing = (Object.keys(HEADERS) as ReportColumn[]).filter((metric) => !(metric in columns));

  // Only materialised when there is a date column to read, because building one
  // object per row is the expensive part of a large file.
  const hasDateColumn = [...DATE_HEADERS.start, ...DATE_HEADERS.end, ...DATE_HEADERS.single].some((alias) =>
    headers.some((header) => normalize(header) === alias),
  );
  let reportingPeriod: DetectedPeriod = null;
  if (hasDateColumn) {
    const records = dataRows.map((row) => {
      const record: Record<string, string> = {};
      headers.forEach((header, index) => {
        if (!(header in record)) record[header] = row[index] ?? '';
      });
      return record;
    });
    reportingPeriod = detectReportingPeriod(records, headers);
  }
  if (!reportingPeriod) {
    // The preamble of a real Google Ads export is where the date range lives.
    for (const line of preamble) {
      const range = detectDateRange(line) ?? detectDateRange(stripToRange(line));
      if (range) {
        reportingPeriod = range;
        break;
      }
    }
  }

  return {
    rows: kept,
    columns,
    recognized,
    missing,
    reportingPeriod,
    detectedCurrency,
    issues,
    totalsRowsDropped: droppedTotalsRows.length,
    droppedTotalsRows,
    delimiter,
    headers,
    preamble,
    rowCount: dataRows.length,
  };
}

/**
 * Pull a date range out of a sentence, e.g. `Campaign report (Jan 1, 2026-Jan
 * 31, 2026)`. Returns the matched span alone so `detectDateRange` can do the
 * strict parsing; returns the line unchanged when nothing looks like a range,
 * which simply fails to parse.
 */
function stripToRange(line: string): string {
  const date = String.raw`(?:[A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}|\d{4}[-/]\d{1,2}[-/]\d{1,2})`;
  const match = new RegExp(`${date}\\s*(?:[-–—]|to)\\s*${date}`, 'i').exec(line);
  return match ? match[0] : line;
}

export class ReportError extends Error {}

export function ratio(numerator: number, denominator: number): number | null {
  if (denominator === 0) return null;
  return numerator / denominator;
}

/** @deprecated Use `ReportColumn`. Kept so existing imports keep compiling. */
export type MetricKey = ReportColumn;
