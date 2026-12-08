/**
 * Date periods, and the rule that decides whether two of them may be compared.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS
 * ──────────────────────────────────────────────────────────────────────────
 * The product analyses one snapshot. The moment a second one arrives, the
 * first question is not "what changed" but "are these two things the same
 * shape". They usually are not. A 30-day export and a 28-day export differ by
 * 7% of a month before anyone touches an account, so a "CPA up 7%" headline
 * built from them is measuring the calendar.
 *
 * Worse, the two can OVERLAP. Ads exports are routinely taken as "last 30
 * days" on a rolling basis, so two files pulled a fortnight apart share a
 * fortnight of spend. Subtracting one from the other double-counts that
 * fortnight and produces a number with no meaning at all.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE RULE
 * ──────────────────────────────────────────────────────────────────────────
 * Alignment is REFUSED, never repaired. There is no scaling to a common
 * length, no pro-rating, no trimming of an overlap. Each of those produces a
 * number that looks like a measurement and is not one. A refusal is a thing
 * the report can say out loud.
 */

/** A calendar date, `YYYY-MM-DD`, no time and no zone. */
export type IsoDate = string;

/** A closed interval. Both ends are INCLUSIVE — the end day is in the period. */
export type DatePeriod = {
  start: IsoDate;
  end: IsoDate;
};

export const MS_PER_DAY = 86_400_000;

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * True only for a date that exists.
 *
 * The round-trip through `Date.UTC` is what rejects `2026-02-30`, which the
 * pattern alone accepts and which `new Date()` silently rolls forward to
 * 2 March. A silently rolled date would put an observation in the wrong month.
 */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText] = match;
  if (yearText === undefined || monthText === undefined || dayText === undefined) return false;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Milliseconds at UTC midnight. Callers must have checked `isIsoDate` first. */
export function toUtcMillis(date: IsoDate): number {
  return Date.parse(`${date}T00:00:00.000Z`);
}

export function toIsoDate(millis: number): IsoDate {
  return new Date(millis).toISOString().slice(0, 10);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return toIsoDate(toUtcMillis(date) + days * MS_PER_DAY);
}

/** Whole days from `from` to `to`, exclusive of `from`. Negative when `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtcMillis(to) - toUtcMillis(from)) / MS_PER_DAY);
}

/** Months since year 0, so two dates in the same month share an index. */
function monthIndex(date: IsoDate): number {
  const millis = toUtcMillis(date);
  const value = new Date(millis);
  return value.getUTCFullYear() * 12 + value.getUTCMonth();
}

function lastDayOfMonth(date: IsoDate): number {
  const value = new Date(toUtcMillis(date));
  // Day 0 of the NEXT month is the last day of this one.
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
}

/** Inclusive length. A single day is 1, not 0. */
export function periodLengthDays(period: DatePeriod): number {
  return daysBetween(period.start, period.end) + 1;
}

export function samePeriod(a: DatePeriod, b: DatePeriod): boolean {
  return a.start === b.start && a.end === b.end;
}

/** True when the two intervals share at least one day. Identical periods overlap. */
export function periodsOverlap(a: DatePeriod, b: DatePeriod): boolean {
  return toUtcMillis(a.start) <= toUtcMillis(b.end) && toUtcMillis(b.start) <= toUtcMillis(a.end);
}

/** A period covering exactly one calendar month, first day to last day. */
export function isWholeCalendarMonth(period: DatePeriod): boolean {
  if (monthIndex(period.start) !== monthIndex(period.end)) return false;
  const start = new Date(toUtcMillis(period.start));
  const end = new Date(toUtcMillis(period.end));
  return start.getUTCDate() === 1 && end.getUTCDate() === lastDayOfMonth(period.end);
}

/* ---------------------------------------------------------------- *
 * Construction
 * ---------------------------------------------------------------- */

export type PeriodFailureCode = 'invalid_date' | 'reversed';

export type PeriodResult =
  | { ok: true; period: DatePeriod }
  | { ok: false; code: PeriodFailureCode; message: string };

/**
 * The only way to obtain a `DatePeriod` that the rest of this module trusts.
 *
 * A reversed range is refused rather than swapped. A swap would silently
 * accept a transposition bug in whatever produced it, and the resulting
 * period would be right by accident — until the day it is wrong by the same
 * accident.
 */
export function makePeriod(start: unknown, end: unknown): PeriodResult {
  if (!isIsoDate(start)) {
    return { ok: false, code: 'invalid_date', message: `Start date "${String(start)}" is not a real YYYY-MM-DD date.` };
  }
  if (!isIsoDate(end)) {
    return { ok: false, code: 'invalid_date', message: `End date "${String(end)}" is not a real YYYY-MM-DD date.` };
  }
  if (toUtcMillis(end) < toUtcMillis(start)) {
    return { ok: false, code: 'reversed', message: `Period ends (${end}) before it starts (${start}).` };
  }
  return { ok: true, period: { start, end } };
}

/* ---------------------------------------------------------------- *
 * Alignment
 * ---------------------------------------------------------------- */

/**
 * The two alignment rules this module recognises.
 *
 * `equal_length` — every period covers the same number of days. Four 7-day
 *   weeks, or three 30-day windows.
 * `calendar_month` — every period is one whole calendar month. These are NOT
 *   equal length (January is 31 days, February 28) and treating them as
 *   equal-length is the mistake this distinction exists to prevent: a
 *   February-to-January comparison of TOTAL spend is 10% apart before any
 *   budget moves. Rates are unaffected; totals are not, and the caller is
 *   told which rule it got so it can say so.
 */
export const PERIOD_ALIGNMENTS = ['equal_length', 'calendar_month'] as const;
export type PeriodAlignment = (typeof PERIOD_ALIGNMENTS)[number];

export type AlignmentFailure =
  | { code: 'no_periods'; message: string }
  | { code: 'invalid_period'; message: string; period: DatePeriod }
  | { code: 'duplicate_period'; message: string; periods: [DatePeriod, DatePeriod] }
  | { code: 'overlapping_periods'; message: string; periods: [DatePeriod, DatePeriod] }
  | { code: 'unequal_length'; message: string; periods: [DatePeriod, DatePeriod] };

export type AlignmentFailureCode = AlignmentFailure['code'];

/** Missing time between two kept periods. Reported, never filled. */
export type PeriodGap = {
  after: DatePeriod;
  before: DatePeriod;
  missingDays: number;
};

export type AlignmentResult =
  | {
      ok: true;
      alignment: PeriodAlignment;
      /** Sorted oldest first. */
      periods: DatePeriod[];
      /** Null under `calendar_month`, where lengths legitimately differ. */
      lengthDays: number | null;
      gaps: PeriodGap[];
    }
  | { ok: false; failures: AlignmentFailure[] };

function sortPeriods(periods: readonly DatePeriod[]): DatePeriod[] {
  return [...periods].sort((a, b) => {
    const byStart = toUtcMillis(a.start) - toUtcMillis(b.start);
    return byStart !== 0 ? byStart : toUtcMillis(a.end) - toUtcMillis(b.end);
  });
}

/**
 * Decide whether a set of periods may be compared, and refuse if it may not.
 *
 * Checks run in this order because each one makes the next meaningful: an
 * invalid date makes an overlap test nonsense, and an overlap makes a length
 * test beside the point.
 *
 * NOTE a deliberate asymmetry: gaps do NOT fail alignment. A missing month is
 * a hole in the record and is reported as one; it does not make the months
 * either side incomparable. An overlap does, because it double-counts.
 */
export function alignPeriods(periods: readonly DatePeriod[]): AlignmentResult {
  const failures: AlignmentFailure[] = [];

  if (periods.length === 0) {
    return { ok: false, failures: [{ code: 'no_periods', message: 'No periods were supplied, so there is nothing to align.' }] };
  }

  for (const period of periods) {
    const checked = makePeriod(period.start, period.end);
    if (!checked.ok) {
      failures.push({ code: 'invalid_period', message: checked.message, period });
    }
  }
  if (failures.length > 0) return { ok: false, failures };

  const sorted = sortPeriods(periods);

  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (previous === undefined || current === undefined) continue;
    if (samePeriod(previous, current)) {
      failures.push({
        code: 'duplicate_period',
        message:
          `The period ${current.start}..${current.end} appears twice. ` +
          'Two reports for one period are a deduplication question, not a comparison.',
        periods: [previous, current],
      });
      continue;
    }
    if (periodsOverlap(previous, current)) {
      failures.push({
        code: 'overlapping_periods',
        message:
          `${previous.start}..${previous.end} and ${current.start}..${current.end} share days. ` +
          'Overlapping periods double-count the shared days, so they are not compared.',
        periods: [previous, current],
      });
    }
  }
  if (failures.length > 0) return { ok: false, failures };

  // Calendar months first: it is the more specific truth, and two 31-day
  // months would otherwise be labelled `equal_length` and later compared on
  // totals against a 28-day February as though all three matched.
  const allWholeMonths = sorted.every((period) => isWholeCalendarMonth(period));
  if (allWholeMonths) {
    return { ok: true, alignment: 'calendar_month', periods: sorted, lengthDays: null, gaps: gapsBetween(sorted) };
  }

  const firstPeriod = sorted[0];
  if (firstPeriod === undefined) {
    return { ok: false, failures: [{ code: 'no_periods', message: 'No periods survived sorting.' }] };
  }
  const lengthDays = periodLengthDays(firstPeriod);
  for (let index = 1; index < sorted.length; index += 1) {
    const current = sorted[index];
    if (current === undefined) continue;
    const currentLength = periodLengthDays(current);
    if (currentLength !== lengthDays) {
      failures.push({
        code: 'unequal_length',
        message:
          `${firstPeriod.start}..${firstPeriod.end} covers ${lengthDays} days and ` +
          `${current.start}..${current.end} covers ${currentLength}. ` +
          'Periods of different lengths are not scaled to match; they are refused.',
        periods: [firstPeriod, current],
      });
    }
  }
  if (failures.length > 0) return { ok: false, failures };

  return { ok: true, alignment: 'equal_length', periods: sorted, lengthDays, gaps: gapsBetween(sorted) };
}

function gapsBetween(sorted: readonly DatePeriod[]): PeriodGap[] {
  const gaps: PeriodGap[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (previous === undefined || current === undefined) continue;
    const missingDays = daysBetween(previous.end, current.start) - 1;
    if (missingDays > 0) gaps.push({ after: previous, before: current, missingDays });
  }
  return gaps;
}

/**
 * How many whole periods are missing inside a gap.
 *
 * Null when the gap is not a whole number of periods. That happens when the
 * cadence changed mid-series — a run of weeks followed by a run of months —
 * and rounding it to "about 3 missing" would state a count nobody can check.
 */
export function gapPeriodCount(gap: PeriodGap, alignment: PeriodAlignment, lengthDays: number | null): number | null {
  if (alignment === 'calendar_month') {
    const months = monthIndex(gap.before.start) - monthIndex(gap.after.end) - 1;
    return months > 0 ? months : null;
  }
  if (lengthDays === null || lengthDays <= 0) return null;
  if (gap.missingDays % lengthDays !== 0) return null;
  return gap.missingDays / lengthDays;
}

/**
 * The guard the spec asks for by name: a current snapshot must not be mixed
 * with a historical one without an explicit alignment decision.
 *
 * Callers that want to compare two things call this and handle the refusal.
 * There is no variant that coerces.
 */
export function comparePeriods(historical: DatePeriod, current: DatePeriod): AlignmentResult {
  return alignPeriods([historical, current]);
}
