/**
 * Observations and series.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT AN OBSERVATION IS
 * ──────────────────────────────────────────────────────────────────────────
 * One entity, one metric set, one date range, one source. That is the whole
 * unit. It is deliberately the smallest thing that can be compared to another
 * thing: an account's October, or a campaign's week 42.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY IDENTITY IS (ENTITY, PERIOD, SOURCE KIND) AND NOT THE FINGERPRINT
 * ──────────────────────────────────────────────────────────────────────────
 * The obvious identity for a stored observation is the hash of the file it
 * came from. It is also wrong. Google Ads stamps the export time into the
 * preamble, so pulling October twice gives two different fingerprints for one
 * October — and keying on the fingerprint would store both, and October's
 * spend would appear twice in every total.
 *
 * So identity is the entity, the period and the source KIND. Re-ingesting one
 * period from one source can only ever replace, never add.
 *
 * That has a consequence worth naming: the second file may carry DIFFERENT
 * numbers for the same October. It usually does — ads platforms backfill
 * conversions for days or weeks after the fact. That is a restatement, not a
 * duplicate, and it is recorded as one so a later "the figure changed" has an
 * answer rather than a shrug.
 */

import { createHash } from 'node:crypto';
import { METRICS, type MetricKey } from '../config';
import type { DataSourceKind } from '../contracts/canonical';
import { TOTAL_FIELDS, deriveMetrics, type DerivedMetrics, type MetricTotals, type TotalField } from '../engines/metrics';
import {
  alignPeriods,
  gapPeriodCount,
  makePeriod,
  type AlignmentFailure,
  type DatePeriod,
  type PeriodAlignment,
  type PeriodGap,
} from './period';
import type { EntityLevel } from './identity';

/* ---------------------------------------------------------------- *
 * Entities and sources
 * ---------------------------------------------------------------- */

export type EntityRef = {
  level: EntityLevel;
  /** The identity key. The ONLY thing equality is decided on. */
  key: string;
  /** Scope. Equal to `key` for an account. */
  accountKey: string;
  /**
   * Carried for display only. Two observations with the same `key` are the
   * same entity even when their labels differ — which is how a stable key
   * survives a rename, and precisely what a name-derived key cannot do.
   */
  label: string;
  /** Which strategy produced `key`, so a series can disclose its own fragility. */
  identityStrategy: string;
};

export type ObservationSource = {
  kind: DataSourceKind;
  /** Adapter identity and version, e.g. `csv@1`. */
  adapter: string;
  /**
   * Fingerprint of the exact input bytes. EVIDENCE, not identity — see the
   * file header. Two fingerprints for one period is normal and expected.
   */
  fingerprint: string;
};

/* ---------------------------------------------------------------- *
 * The observation
 * ---------------------------------------------------------------- */

export type Observation = {
  /** Deterministic. See `observationId`. */
  id: string;
  entity: EntityRef;
  period: DatePeriod;
  source: ObservationSource;
  /** Exactly what the source reported. Nulls preserved, as everywhere else. */
  observed: MetricTotals;
  /** Computed from `observed`, by `metrics.ts`, in the constructor and nowhere else. */
  derived: DerivedMetrics;
  /**
   * When this reading was taken. Orders RESTATEMENTS of one period. It never
   * orders the series — periods do that, and conflating the two is how a
   * backfilled September ends up plotted after October.
   */
  recordedAt: string;
};

/**
 * The identity of an observation, written down.
 *
 * Hashed rather than concatenated so the id has a fixed width in a store, and
 * segment-encoded before hashing so no entity key can collide with another by
 * containing the separator.
 */
export function observationId(entityKey: string, period: DatePeriod, sourceKind: DataSourceKind): string {
  const material = [entityKey, period.start, period.end, sourceKind].map((part) => encodeURIComponent(part)).join('|');
  return createHash('sha256').update(material, 'utf8').digest('hex').slice(0, 32);
}

export type ObservationInput = {
  entity: EntityRef;
  period: DatePeriod;
  source: ObservationSource;
  observed: MetricTotals;
  /** Defaults to now. Supplied explicitly by anything replaying a store. */
  recordedAt?: string;
};

export type ObservationResult =
  | { ok: true; observation: Observation }
  | { ok: false; code: 'invalid_period' | 'invalid_entity'; message: string };

/**
 * The only constructor.
 *
 * It exists so `derived` can never be anything other than `deriveMetrics` of
 * `observed`. A hand-built observation with a plausible CTR typed in beside
 * mismatched totals is a fabricated measurement, and making the constructor
 * the only door is how that is prevented structurally rather than by review.
 */
export function makeObservation(input: ObservationInput): ObservationResult {
  if (input.entity.key.trim().length === 0) {
    return { ok: false, code: 'invalid_entity', message: 'An observation needs a non-empty entity key.' };
  }
  const period = makePeriod(input.period.start, input.period.end);
  if (!period.ok) {
    return { ok: false, code: 'invalid_period', message: period.message };
  }
  return {
    ok: true,
    observation: {
      id: observationId(input.entity.key, period.period, input.source.kind),
      entity: input.entity,
      period: period.period,
      source: input.source,
      observed: { ...input.observed },
      derived: deriveMetrics(input.observed),
      recordedAt: input.recordedAt ?? new Date().toISOString(),
    },
  };
}

/* ---------------------------------------------------------------- *
 * Reading a value
 * ---------------------------------------------------------------- */

/** Anything a series can be taken over: the five measured totals, or a derived rate. */
export type HistoryMetric = MetricKey | TotalField;

const DERIVED_KEYS = new Set<string>(METRICS);
const TOTAL_KEYS = new Set<string>(TOTAL_FIELDS);

export function isTotalField(metric: HistoryMetric): metric is TotalField {
  return TOTAL_KEYS.has(metric);
}

export function isDerivedMetric(metric: HistoryMetric): metric is MetricKey {
  return DERIVED_KEYS.has(metric);
}

/** Null when the source did not supply what the metric needs. Never zero. */
export function observationValue(observation: Observation, metric: HistoryMetric): number | null {
  if (isTotalField(metric)) return observation.observed[metric];
  if (isDerivedMetric(metric)) return observation.derived[metric];
  return null;
}

/* ---------------------------------------------------------------- *
 * Deduplication
 * ---------------------------------------------------------------- */

export type RestatedField = {
  field: TotalField;
  from: number | null;
  to: number | null;
};

/**
 * One period's figures changed between two ingests of the same source.
 *
 * Kept rather than discarded: "the October CPA in last month's report was
 * 42 and is now 38" is a question a client asks, and the only answer that is
 * not a guess is the record of the restatement.
 */
export type Restatement = {
  observationId: string;
  entityKey: string;
  period: DatePeriod;
  changed: RestatedField[];
  supersededRecordedAt: string;
  supersededFingerprint: string;
  acceptedRecordedAt: string;
  acceptedFingerprint: string;
};

export type DedupeOutcome = {
  /** One observation per id. Never more. */
  observations: Observation[];
  accepted: number;
  /** Inputs collapsed into an already-present id. `accepted + this === input length`. */
  duplicatesIgnored: number;
  restatements: Restatement[];
};

function changedFields(previous: Observation, next: Observation): RestatedField[] {
  const changed: RestatedField[] = [];
  for (const field of TOTAL_FIELDS) {
    const from = previous.observed[field] ?? null;
    const to = next.observed[field] ?? null;
    if (from !== to) changed.push({ field, from, to });
  }
  return changed;
}

/**
 * Collapse repeated ingests of the same (entity, period, source) to one point.
 *
 * Newest `recordedAt` wins. Ties keep the one seen first, so the function is
 * deterministic on replay — a store that re-reads its own rows in a different
 * order must produce the same series, or yesterday's report cannot be
 * reproduced.
 */
export function dedupeObservations(observations: readonly Observation[]): DedupeOutcome {
  const groups = new Map<string, Observation[]>();
  const order: string[] = [];
  for (const observation of observations) {
    const existing = groups.get(observation.id);
    if (existing) {
      existing.push(observation);
    } else {
      groups.set(observation.id, [observation]);
      order.push(observation.id);
    }
  }

  const kept: Observation[] = [];
  const restatements: Restatement[] = [];
  let duplicatesIgnored = 0;

  for (const id of order) {
    const group = groups.get(id);
    if (!group || group.length === 0) continue;
    duplicatesIgnored += group.length - 1;

    let winner = group[0];
    if (winner === undefined) continue;
    for (let index = 1; index < group.length; index += 1) {
      const candidate = group[index];
      if (candidate === undefined) continue;
      // Strictly later only: an equal timestamp keeps the earlier arrival.
      if (Date.parse(candidate.recordedAt) > Date.parse(winner.recordedAt)) winner = candidate;
    }

    // The most recent loser is what the winner actually superseded.
    let superseded: Observation | null = null;
    for (const candidate of group) {
      if (candidate === winner) continue;
      if (superseded === null || Date.parse(candidate.recordedAt) > Date.parse(superseded.recordedAt)) {
        superseded = candidate;
      }
    }
    if (superseded) {
      const changed = changedFields(superseded, winner);
      if (changed.length > 0) {
        restatements.push({
          observationId: id,
          entityKey: winner.entity.key,
          period: winner.period,
          changed,
          supersededRecordedAt: superseded.recordedAt,
          supersededFingerprint: superseded.source.fingerprint,
          acceptedRecordedAt: winner.recordedAt,
          acceptedFingerprint: winner.source.fingerprint,
        });
      }
    }

    kept.push(winner);
  }

  return { observations: kept, accepted: kept.length, duplicatesIgnored, restatements };
}

/* ---------------------------------------------------------------- *
 * Series
 * ---------------------------------------------------------------- */

export type ObservationSeries = {
  entity: EntityRef;
  /** Deduplicated, aligned, non-overlapping, sorted oldest first. */
  observations: readonly Observation[];
  alignment: PeriodAlignment;
  /** Null under `calendar_month`. */
  lengthDays: number | null;
  /** Holes in the record. Reported; never filled. */
  gaps: readonly PeriodGap[];
  ingestion: {
    accepted: number;
    duplicatesIgnored: number;
    restatements: readonly Restatement[];
  };
};

export type SeriesFailureCode = 'empty' | 'mixed_entities' | 'misaligned';

export type SeriesResult =
  | { ok: true; series: ObservationSeries }
  | { ok: false; code: SeriesFailureCode; message: string; failures?: AlignmentFailure[] };

/**
 * Build a series, or refuse.
 *
 * The refusal is the feature. Every path that would have produced a
 * comparable-looking number from incomparable periods ends here instead.
 */
export function buildSeries(observations: readonly Observation[]): SeriesResult {
  if (observations.length === 0) {
    return { ok: false, code: 'empty', message: 'A series needs at least one observation.' };
  }

  const first = observations[0];
  if (first === undefined) {
    return { ok: false, code: 'empty', message: 'A series needs at least one observation.' };
  }
  const entityKey = first.entity.key;
  for (const observation of observations) {
    if (observation.entity.key !== entityKey) {
      return {
        ok: false,
        code: 'mixed_entities',
        message:
          `Observations describe different entities ("${entityKey}" and "${observation.entity.key}"). ` +
          'A series is one entity over time.',
      };
    }
  }

  const deduped = dedupeObservations(observations);
  const alignment = alignPeriods(deduped.observations.map((observation) => observation.period));
  if (!alignment.ok) {
    return {
      ok: false,
      code: 'misaligned',
      message: alignment.failures.map((failure) => failure.message).join(' '),
      failures: alignment.failures,
    };
  }

  const byPeriod = new Map(deduped.observations.map((observation) => [`${observation.period.start}..${observation.period.end}`, observation]));
  const sorted: Observation[] = [];
  for (const period of alignment.periods) {
    const observation = byPeriod.get(`${period.start}..${period.end}`);
    if (observation) sorted.push(observation);
  }

  // The entity ref of the NEWEST observation, so the series carries the most
  // recent label. The key is identical across all of them by the check above.
  const newest = sorted[sorted.length - 1];

  return {
    ok: true,
    series: {
      entity: newest?.entity ?? first.entity,
      observations: sorted,
      alignment: alignment.alignment,
      lengthDays: alignment.lengthDays,
      gaps: alignment.gaps,
      ingestion: {
        accepted: deduped.accepted,
        duplicatesIgnored: deduped.duplicatesIgnored,
        restatements: deduped.restatements,
      },
    },
  };
}

/* ---------------------------------------------------------------- *
 * Operations that are safe on sparse data
 * ---------------------------------------------------------------- */

export type MetricPoint = {
  period: DatePeriod;
  value: number;
};

/**
 * The points a metric actually has, and how many it does not.
 *
 * Nulls are DROPPED, not interpolated, not forward-filled and not zeroed. A
 * month whose conversion column was missing from the export is not a month
 * with zero conversions, and inventing a point there would put a fabricated
 * value into every downstream average. The count of dropped points travels
 * with the result so a caller can refuse, or disclose.
 */
export function metricPoints(series: ObservationSeries, metric: HistoryMetric): { points: MetricPoint[]; missing: number } {
  const points: MetricPoint[] = [];
  let missing = 0;
  for (const observation of series.observations) {
    const value = observationValue(observation, metric);
    if (value === null || !Number.isFinite(value)) {
      missing += 1;
      continue;
    }
    points.push({ period: observation.period, value });
  }
  return { points, missing };
}

export type SeriesCoverage = {
  /** Periods present. */
  observed: number;
  /**
   * Whole periods missing inside gaps, or null when a gap is not a whole
   * number of periods — a cadence change, which is not counted by guessing.
   */
  missingPeriods: number | null;
  /** `observed + missingPeriods`, or null when that cannot be stated. */
  expected: number | null;
  /** Null when `expected` is unknown. Never rounded up to look complete. */
  completeness: number | null;
};

export function seriesCoverage(series: ObservationSeries): SeriesCoverage {
  const observed = series.observations.length;
  let missing = 0;
  for (const gap of series.gaps) {
    const count = gapPeriodCount(gap, series.alignment, series.lengthDays);
    if (count === null) {
      return { observed, missingPeriods: null, expected: null, completeness: null };
    }
    missing += count;
  }
  const expected = observed + missing;
  return {
    observed,
    missingPeriods: missing,
    expected,
    completeness: expected > 0 ? observed / expected : null,
  };
}

export function earliestObservation(series: ObservationSeries): Observation | null {
  return series.observations[0] ?? null;
}

export function latestObservation(series: ObservationSeries): Observation | null {
  return series.observations[series.observations.length - 1] ?? null;
}

/**
 * How many points a capability actually has to work with for one metric.
 *
 * NOT `observations.length`. A six-month series whose ROAS is null in four
 * months has two ROAS points, and a threshold checked against six would let a
 * two-point forecast through.
 */
export function usableObservations(series: ObservationSeries, metric: HistoryMetric): number {
  return metricPoints(series, metric).points.length;
}
