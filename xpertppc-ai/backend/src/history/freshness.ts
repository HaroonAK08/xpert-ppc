/**
 * How old the record is, and what to fetch next.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY A RESTATEMENT WINDOW IS NOT OPTIONAL
 * ──────────────────────────────────────────────────────────────────────────
 * Ads platforms do not finish counting when a day ends. A view-through or
 * delayed conversion is attributed back to the click that caused it, days or
 * weeks later, so the October figures pulled on 1 November are not the
 * October figures pulled on 1 December. An incremental sync that fetches only
 * what it has never seen will therefore freeze the first, least complete
 * reading of every period and then report trends built out of that artefact:
 * every month looks worse than the one before it, because every month is
 * younger than the one before it.
 *
 * So the plan always re-fetches a trailing window as well as the new period.
 * Re-ingesting an already-stored period is safe by construction — observation
 * identity is (entity, period, source kind), so the re-fetch replaces and
 * records a restatement rather than adding a second point.
 */

import type { DataSourceKind } from '../contracts/canonical';
import { addDays, daysBetween, isIsoDate, makePeriod, type DatePeriod, type IsoDate } from './period';
import { latestObservation, type ObservationSeries } from './observation';

/* ---------------------------------------------------------------- *
 * Freshness
 * ---------------------------------------------------------------- */

export type FreshnessState = 'fresh' | 'stale' | 'unknown';

export type FreshnessPolicy = {
  /** Days after a period's END beyond which the newest reading no longer describes now. */
  maxAgeDays: number;
  basis: 'judgement';
  reasoning: string;
};

/**
 * JUDGEMENT CALL, and labelled as one.
 *
 * On a monthly cadence the newest closed month is already up to 31 days old
 * the moment the next one begins, and an export is rarely taken the same day.
 * 45 allows for that and no more. It is not derived from anything; a weekly
 * reporting shop should set it far lower.
 */
export const DEFAULT_FRESHNESS_POLICY: FreshnessPolicy = {
  maxAgeDays: 45,
  basis: 'judgement',
  reasoning:
    'A monthly cadence leaves the newest closed month up to 31 days old before the next one closes, plus ' +
    'time for the export to be taken. 45 is a judgement call, not a measured number.',
};

export type FreshnessAssessment = {
  state: FreshnessState;
  /** End of the newest period in the record. */
  newestPeriodEnd: IsoDate | null;
  /** Days from that end to `asOf`. Null when it cannot be computed. */
  ageDays: number | null;
  maxAgeDays: number;
  reason: string;
};

export function assessFreshness(
  series: ObservationSeries,
  asOf: string,
  policy: FreshnessPolicy = DEFAULT_FRESHNESS_POLICY,
): FreshnessAssessment {
  const newest = latestObservation(series);
  if (!newest) {
    return {
      state: 'unknown',
      newestPeriodEnd: null,
      ageDays: null,
      maxAgeDays: policy.maxAgeDays,
      reason: 'The series has no observations.',
    };
  }
  if (!isIsoDate(asOf)) {
    // Not defaulted to today. A caller that passed a bad date would get an
    // age measured from a moment it did not choose.
    return {
      state: 'unknown',
      newestPeriodEnd: newest.period.end,
      ageDays: null,
      maxAgeDays: policy.maxAgeDays,
      reason: `"${asOf}" is not a YYYY-MM-DD date, so age cannot be measured.`,
    };
  }

  const ageDays = daysBetween(newest.period.end, asOf);
  if (ageDays < 0) {
    return {
      state: 'unknown',
      newestPeriodEnd: newest.period.end,
      ageDays,
      maxAgeDays: policy.maxAgeDays,
      reason: 'The newest period ends after the date it is being assessed against.',
    };
  }

  return {
    state: ageDays <= policy.maxAgeDays ? 'fresh' : 'stale',
    newestPeriodEnd: newest.period.end,
    ageDays,
    maxAgeDays: policy.maxAgeDays,
    reason:
      ageDays <= policy.maxAgeDays
        ? `Newest period ended ${ageDays} day(s) ago, within the ${policy.maxAgeDays}-day policy.`
        : `Newest period ended ${ageDays} day(s) ago, past the ${policy.maxAgeDays}-day policy.`,
  };
}

/* ---------------------------------------------------------------- *
 * Incremental sync
 * ---------------------------------------------------------------- */

/**
 * JUDGEMENT CALL. Seven days covers the bulk of Google's and Meta's
 * conversion backfill for click-through conversions on short windows. It does
 * NOT cover a 30-day view-through window, and an account using one needs a
 * larger figure. There is no measurement behind this number.
 */
export const DEFAULT_RESTATEMENT_WINDOW_DAYS = 7;

export type SyncCursor = {
  entityKey: string;
  source: DataSourceKind;
  /** Inclusive end of the newest period successfully ingested. Null before the first sync. */
  throughDate: IsoDate | null;
  /** Where a first sync should begin. Null means nobody has said, and nothing is guessed. */
  backfillFrom: IsoDate | null;
  lastSyncedAt: string | null;
  restatementWindowDays: number;
};

export function newSyncCursor(entityKey: string, source: DataSourceKind, backfillFrom: IsoDate | null = null): SyncCursor {
  return {
    entityKey,
    source,
    throughDate: null,
    backfillFrom,
    lastSyncedAt: null,
    restatementWindowDays: DEFAULT_RESTATEMENT_WINDOW_DAYS,
  };
}

export type SyncPlan =
  | {
      action: 'fetch';
      period: DatePeriod;
      /**
       * An already-ingested stretch to pull again for restatements. Null when
       * the cursor's window is zero. Overlaps `period` by design and is
       * reconciled by observation identity, not by arithmetic.
       */
      restatementRefetch: DatePeriod | null;
      reason: string;
    }
  | { action: 'up_to_date'; reason: string }
  | { action: 'blocked'; code: 'no_start_date' | 'invalid_cursor' | 'invalid_cadence'; reason: string };

/**
 * What to fetch next, or why nothing can be.
 *
 * `cadenceDays` is required rather than inferred. Inferring it from the
 * existing record would make the first sync after a cadence change silently
 * fetch the wrong window, and two periods of different lengths cannot be
 * aligned anyway.
 */
export function planIncrementalSync(cursor: SyncCursor, asOf: string, cadenceDays: number): SyncPlan {
  if (!Number.isInteger(cadenceDays) || cadenceDays <= 0) {
    return { action: 'blocked', code: 'invalid_cadence', reason: `Cadence must be a positive whole number of days, got ${cadenceDays}.` };
  }
  if (!isIsoDate(asOf)) {
    return { action: 'blocked', code: 'invalid_cursor', reason: `"${asOf}" is not a YYYY-MM-DD date.` };
  }

  if (cursor.throughDate === null) {
    if (cursor.backfillFrom === null || !isIsoDate(cursor.backfillFrom)) {
      // Guessing a start date would invent a history window nobody asked for
      // and silently decide how far back the record claims to go.
      return {
        action: 'blocked',
        code: 'no_start_date',
        reason: 'Nothing has been ingested and no backfill start date was given. A first sync needs an explicit start.',
      };
    }
    const firstEnd = addDays(cursor.backfillFrom, cadenceDays - 1);
    if (daysBetween(firstEnd, asOf) < 0) {
      return { action: 'up_to_date', reason: `The first ${cadenceDays}-day period ends ${firstEnd}, which has not happened yet.` };
    }
    const first = makePeriod(cursor.backfillFrom, firstEnd);
    if (!first.ok) return { action: 'blocked', code: 'invalid_cursor', reason: first.message };
    return {
      action: 'fetch',
      period: first.period,
      restatementRefetch: null,
      reason: 'First sync. Nothing has been ingested, so there is nothing to restate.',
    };
  }

  if (!isIsoDate(cursor.throughDate)) {
    return { action: 'blocked', code: 'invalid_cursor', reason: `Cursor throughDate "${cursor.throughDate}" is not a YYYY-MM-DD date.` };
  }

  const nextStart = addDays(cursor.throughDate, 1);
  const nextEnd = addDays(nextStart, cadenceDays - 1);
  if (daysBetween(nextEnd, asOf) < 0) {
    return {
      action: 'up_to_date',
      reason: `The next ${cadenceDays}-day period ends ${nextEnd}, which has not happened yet. A part-period is not fetched.`,
    };
  }

  const next = makePeriod(nextStart, nextEnd);
  if (!next.ok) return { action: 'blocked', code: 'invalid_cursor', reason: next.message };

  const windowDays = Math.max(0, Math.trunc(cursor.restatementWindowDays));
  let restatementRefetch: DatePeriod | null = null;
  if (windowDays > 0) {
    const refetch = makePeriod(addDays(cursor.throughDate, 1 - windowDays), cursor.throughDate);
    if (refetch.ok) restatementRefetch = refetch.period;
  }

  return {
    action: 'fetch',
    period: next.period,
    restatementRefetch,
    reason:
      windowDays > 0
        ? `Next period plus the trailing ${windowDays}-day restatement window, because conversions backfill.`
        : 'Next period. The restatement window is zero, so already-ingested days are not re-read.',
  };
}

/**
 * Advance the cursor after a successful ingest.
 *
 * Only ever forwards. A sync that returned an older period than the cursor
 * already covers must not rewind it, or the next plan would re-fetch
 * everything and the record would churn.
 */
export function advanceCursor(cursor: SyncCursor, ingested: DatePeriod, syncedAt: string): SyncCursor {
  const isNewer = cursor.throughDate === null || daysBetween(cursor.throughDate, ingested.end) > 0;
  return {
    ...cursor,
    throughDate: isNewer ? ingested.end : cursor.throughDate,
    lastSyncedAt: syncedAt,
  };
}
