import mongoose, { Types, type PipelineStage } from 'mongoose';
import {
  ACTIVITY_ACTIONS,
  DENY_REASONS,
  EMAIL_STATUSES,
  ENROLLMENT_STATUSES,
  JOB_STATUSES,
  LEAD_QUALIFICATIONS,
  LEAD_STATUSES,
  RUN_OUTCOMES,
  SEND_STATUSES,
  SUPPRESSION_REASONS,
  type ActivityAction,
  type EmailStatus,
  type EnrollmentStatus,
  type JobStatus,
  type LeadQualification,
  type LeadStatus,
  type RunOutcome,
  type SendStatus,
  type SuppressionReason,
} from '../../contracts';
import { ValidationError } from '../../core/errors';
import { LeadActivity } from '../activity/activity.model';
import { AutomationRun } from '../automation/run.model';
import { Lead } from '../lead/lead.model';
import { QueueJob } from '../queue/job.model';
import { Suppression } from '../suppression/suppression.model';

/**
 * Reporting reads. Every number here is a count or an average over documents
 * that actually exist; nothing is estimated, extrapolated or projected.
 *
 * Two rules shape the whole file:
 *
 * 1. **Absent is not zero.** A bucket that is missing from a response reads as
 *    "we do not know"; a bucket holding 0 reads as "none happened". Those are
 *    different facts, so every enum-keyed result is zero-filled from the
 *    contracts' vocabulary.
 * 2. **No data is not 0%.** A ratio whose denominator is 0 is `null`, never 0 —
 *    "no leads yet" must not render as "0% conversion".
 *
 * Everything runs as a Mongo aggregation rather than as in-memory filtering, so
 * these stay usable when the collections are large.
 */

/* ------------------------------------------------------------------ *
 * Shared helpers
 * ------------------------------------------------------------------ */

/**
 * Bucket for documents that store no value at all for the grouped field. Kept
 * separate from every real enum value: "nothing was recorded" is its own fact,
 * and folding it into a real bucket would overstate that bucket.
 */
export const UNKNOWN_BUCKET = 'unknown';

type CountRow = { _id: unknown; count: number };

function zeroFilled<K extends string>(keys: readonly K[]): Record<K, number> {
  const out: Record<string, number> = {};
  for (const key of keys) out[key] = 0;
  return out as Record<K, number>;
}

/**
 * Folds `$group` output into a zero-filled record.
 *
 * Keys outside the enum can only come from a direct database write (the schemas
 * validate the enums), and they are kept rather than dropped so the buckets
 * still reconcile with the reported total. A silently discarded bucket would
 * make the parts stop summing to the whole.
 */
function applyCounts<K extends string>(target: Record<K, number>, rows: readonly CountRow[] | undefined): void {
  const bucket = target as Record<string, number>;
  for (const row of rows ?? []) {
    const key = typeof row._id === 'string' && row._id.length > 0 ? row._id : UNKNOWN_BUCKET;
    bucket[key] = (bucket[key] ?? 0) + row.count;
  }
}

function sumOf(record: Record<string, number>): number {
  return Object.values(record).reduce((total, value) => total + value, 0);
}

/** Two decimals is plenty for an hour count and keeps float noise out of the response. */
function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/* ------------------------------------------------------------------ *
 * Lead totals
 * ------------------------------------------------------------------ */

export type LeadTotals = {
  total: number;
  byStatus: Record<LeadStatus, number>;
  byQualification: Record<LeadQualification, number>;
  byEmailStatus: Record<EmailStatus, number>;
};

export async function leadTotals(): Promise<LeadTotals> {
  type Facets = {
    total: { count: number }[];
    byStatus: CountRow[];
    byQualification: CountRow[];
    byEmailStatus: CountRow[];
  };

  const rows = await Lead.aggregate<Facets>([
    {
      $facet: {
        total: [{ $count: 'count' }],
        byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        byQualification: [{ $group: { _id: '$qualification', count: { $sum: 1 } } }],
        byEmailStatus: [{ $group: { _id: '$emailStatus', count: { $sum: 1 } } }],
      },
    },
  ]);

  // noUncheckedIndexedAccess: an empty collection still yields one facet row,
  // but the type cannot know that, so the absence is handled rather than asserted.
  const facets = rows[0];

  const byStatus = zeroFilled(LEAD_STATUSES);
  const byQualification = zeroFilled(LEAD_QUALIFICATIONS);
  const byEmailStatus = zeroFilled(EMAIL_STATUSES);

  applyCounts(byStatus, facets?.byStatus);
  applyCounts(byQualification, facets?.byQualification);
  applyCounts(byEmailStatus, facets?.byEmailStatus);

  return {
    total: facets?.total[0]?.count ?? 0,
    byStatus,
    byQualification,
    byEmailStatus,
  };
}

/* ------------------------------------------------------------------ *
 * Leads by source
 * ------------------------------------------------------------------ */

export type LeadSourceCount = {
  source: string;
  /**
   * Empty string when the lead carried no detail. Grouped alongside `source`
   * rather than under it, so "toolkit / google-ads" and "toolkit / website-seo"
   * stay distinguishable — collapsing them would hide which campaign works.
   */
  sourceDetail: string;
  count: number;
};

export async function leadsBySource(limit?: number): Promise<LeadSourceCount[]> {
  const pipeline: PipelineStage[] = [
    { $group: { _id: { source: '$source', sourceDetail: '$sourceDetail' }, count: { $sum: 1 } } },
    // Secondary sort keys make the order deterministic when counts tie.
    { $sort: { count: -1, '_id.source': 1, '_id.sourceDetail': 1 } },
  ];
  if (typeof limit === 'number') pipeline.push({ $limit: limit });
  pipeline.push({
    $project: {
      _id: 0,
      source: { $ifNull: ['$_id.source', UNKNOWN_BUCKET] },
      sourceDetail: { $ifNull: ['$_id.sourceDetail', ''] },
      count: 1,
    },
  });

  return Lead.aggregate<LeadSourceCount>(pipeline);
}

/* ------------------------------------------------------------------ *
 * Lead trend
 * ------------------------------------------------------------------ */

export type TrendInterval = 'day' | 'week';
export type TrendPoint = { period: string; count: number };
export type TrendOptions = { from: Date; to: Date; interval: TrendInterval };

const DAY_MS = 24 * 60 * 60 * 1000;
/** A window this long is a mistake, not a report. Refused rather than truncated. */
const MAX_TREND_BUCKETS = 1000;

/** Buckets are UTC calendar days / ISO weeks (Monday start), matching `$dateTrunc` below. */
function truncateUtc(date: Date, interval: TrendInterval): Date {
  const truncated = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  if (interval === 'week') {
    const daysSinceMonday = (truncated.getUTCDay() + 6) % 7;
    truncated.setUTCDate(truncated.getUTCDate() - daysSinceMonday);
  }
  return truncated;
}

function periodKey(date: Date): string {
  // ISO 8601 calendar date. The time part is always midnight UTC by construction.
  return date.toISOString().slice(0, 10);
}

/**
 * Counts of leads created per bucket, with **quiet buckets present and set to 0**.
 * A chart that simply omits a quiet day implies the data was missing that day,
 * which is a different and much more alarming statement than "nobody signed up".
 */
export async function leadTrend({ from, to, interval }: TrendOptions): Promise<TrendPoint[]> {
  if (from.getTime() > to.getTime()) return [];

  const start = truncateUtc(from, interval);
  const end = truncateUtc(to, interval);
  const stepMs = interval === 'week' ? 7 * DAY_MS : DAY_MS;
  const bucketCount = Math.floor((end.getTime() - start.getTime()) / stepMs) + 1;
  if (bucketCount > MAX_TREND_BUCKETS) {
    throw new ValidationError(
      `That window needs ${bucketCount} buckets; the maximum is ${MAX_TREND_BUCKETS}. Narrow the range or use interval=week.`,
    );
  }

  type TrendRow = { _id: Date; count: number };
  const rows = await Lead.aggregate<TrendRow>([
    { $match: { createdAt: { $gte: from, $lte: to } } },
    {
      $group: {
        _id: {
          $dateTrunc: {
            date: '$createdAt',
            unit: interval,
            timezone: 'UTC',
            ...(interval === 'week' ? { startOfWeek: 'monday' } : {}),
          },
        },
        count: { $sum: 1 },
      },
    },
  ]);

  const counted = new Map<string, number>();
  for (const row of rows) {
    if (!(row._id instanceof Date)) continue;
    counted.set(periodKey(row._id), row.count);
  }

  const points: TrendPoint[] = [];
  for (let cursor = start.getTime(); cursor <= end.getTime(); cursor += stepMs) {
    const key = periodKey(new Date(cursor));
    points.push({ period: key, count: counted.get(key) ?? 0 });
  }
  return points;
}

/* ------------------------------------------------------------------ *
 * Conversion
 * ------------------------------------------------------------------ */

export type ConversionStats = {
  totalLeads: number;
  /** Leads whose pipeline status is 'converted'. The stored fact, not a guess. */
  converted: number;
  /**
   * `converted / totalLeads`, or **null when there are no leads at all**.
   * 0/0 is undefined, and rendering it as 0 would claim a conversion failure
   * where there is simply nothing to convert yet.
   */
  conversionRate: number | null;
  /**
   * Mean of `convertedAt - createdAt`, null when no converted lead carries a
   * usable timestamp. Only leads that have one are averaged; see
   * `convertedWithTimestamp` for the sample this number is actually based on.
   */
  averageHoursToConvert: number | null;
  /**
   * Size of the sample behind `averageHoursToConvert`. Reported because it can
   * be smaller than `converted` — a lead imported straight into the 'converted'
   * status has no `convertedAt`, and inventing one would fabricate a duration.
   */
  convertedWithTimestamp: number;
};

export async function conversionStats(): Promise<ConversionStats> {
  type Facets = {
    total: { count: number }[];
    converted: { count: number }[];
    timing: { avgMs: number | null; sample: number }[];
  };

  const rows = await Lead.aggregate<Facets>([
    {
      $facet: {
        total: [{ $count: 'count' }],
        converted: [{ $match: { status: 'converted' } }, { $count: 'count' }],
        timing: [
          { $match: { status: 'converted', convertedAt: { $ne: null }, createdAt: { $ne: null } } },
          { $project: { ms: { $subtract: ['$convertedAt', '$createdAt'] } } },
          // A negative duration means the stored timestamps disagree with each
          // other; averaging it in would corrupt a real number with a broken one.
          { $match: { ms: { $gte: 0 } } },
          { $group: { _id: null, avgMs: { $avg: '$ms' }, sample: { $sum: 1 } } },
        ],
      },
    },
  ]);

  const facets = rows[0];
  const totalLeads = facets?.total[0]?.count ?? 0;
  const converted = facets?.converted[0]?.count ?? 0;
  const timing = facets?.timing[0];

  const conversionRate = totalLeads === 0 ? null : round(converted / totalLeads, 4);
  const averageHoursToConvert =
    timing && typeof timing.avgMs === 'number' && timing.sample > 0
      ? round(timing.avgMs / (60 * 60 * 1000), 2)
      : null;

  return {
    totalLeads,
    converted,
    conversionRate,
    averageHoursToConvert,
    convertedWithTimestamp: timing?.sample ?? 0,
  };
}

/* ------------------------------------------------------------------ *
 * Automation
 * ------------------------------------------------------------------ */

export type AutomationRuleStat = {
  ruleId: string;
  /** Absent when the rule row is gone or unreadable — not guessed at. */
  name?: string;
  matched: number;
  failed: number;
  skipped: number;
  total: number;
};

export type AutomationStats = {
  totalRuns: number;
  byOutcome: Record<RunOutcome, number>;
  topRules: AutomationRuleStat[];
};

/**
 * Rule names live in the automation module, which this module does not import
 * from beyond the run model. The collection is read directly: when the model is
 * registered its own collection name is used, otherwise Mongoose's default
 * pluralisation. A name that cannot be resolved is omitted, never invented.
 */
async function resolveRuleNames(ids: readonly Types.ObjectId[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const db = mongoose.connection.db;
  if (!db || ids.length === 0) return names;

  const collectionName = mongoose.models.AutomationRule?.collection.name ?? 'automationrules';
  const rows = await db
    .collection(collectionName)
    .find({ _id: { $in: ids } }, { projection: { name: 1 } })
    .toArray();

  for (const row of rows) {
    const name: unknown = row.name;
    if (typeof name === 'string' && name.length > 0) names.set(String(row._id), name);
  }
  return names;
}

export async function automationStats(topRuleLimit = 10): Promise<AutomationStats> {
  type RuleRow = {
    _id: Types.ObjectId;
    matched: number;
    failed: number;
    skipped: number;
    total: number;
  };
  type Facets = {
    total: { count: number }[];
    byOutcome: CountRow[];
    topRules: RuleRow[];
  };

  const rows = await AutomationRun.aggregate<Facets>([
    {
      $facet: {
        total: [{ $count: 'count' }],
        byOutcome: [{ $group: { _id: '$outcome', count: { $sum: 1 } } }],
        topRules: [
          {
            $group: {
              _id: '$ruleId',
              matched: { $sum: { $cond: [{ $eq: ['$outcome', 'matched'] }, 1, 0] } },
              failed: { $sum: { $cond: [{ $eq: ['$outcome', 'failed'] }, 1, 0] } },
              skipped: { $sum: { $cond: [{ $eq: ['$outcome', 'skipped'] }, 1, 0] } },
              total: { $sum: 1 },
            },
          },
          { $sort: { matched: -1, failed: -1, total: -1, _id: 1 } },
          { $limit: topRuleLimit },
        ],
      },
    },
  ]);

  const facets = rows[0];
  const byOutcome = zeroFilled(RUN_OUTCOMES);
  applyCounts(byOutcome, facets?.byOutcome);

  const ruleRows = facets?.topRules ?? [];
  const names = await resolveRuleNames(ruleRows.map((row) => row._id));

  const topRules: AutomationRuleStat[] = ruleRows.map((row) => {
    const ruleId = String(row._id);
    const name = names.get(ruleId);
    return {
      ruleId,
      ...(name !== undefined ? { name } : {}),
      matched: row.matched,
      failed: row.failed,
      skipped: row.skipped,
      total: row.total,
    };
  });

  // An empty run collection reports zeroes, not nulls: "no automation has run"
  // is a measured fact, unlike a ratio with no denominator.
  return { totalRuns: facets?.total[0]?.count ?? 0, byOutcome, topRules };
}

/* ------------------------------------------------------------------ *
 * Email
 * ------------------------------------------------------------------ */

export const EMAIL_ACTIONS = [
  'email_sent',
  'email_failed',
  'email_suppressed',
  'sequence_step_sent',
  'unsubscribed',
] as const satisfies readonly ActivityAction[];
export type EmailAction = (typeof EMAIL_ACTIONS)[number];

export type EmailStats = {
  byAction: Record<EmailAction, number>;
  /**
   * Why mail did not go out, from `email_suppressed` metadata. This is the most
   * operationally useful number the engine produces: without it, "emails are not
   * sending" has no answer. Zero-filled across the contracts' DENY_REASONS;
   * entries with no stored reason land in `unknown` rather than being guessed.
   */
  suppressedByReason: Record<string, number>;
  suppressionListSize: number;
  suppressionListByReason: Record<SuppressionReason, number>;
};

export async function emailStats(): Promise<EmailStats> {
  type Facets = {
    byAction: CountRow[];
    suppressedByReason: CountRow[];
  };

  const [activityRows, suppressionRows, suppressionListSize] = await Promise.all([
    LeadActivity.aggregate<Facets>([
      { $match: { action: { $in: [...EMAIL_ACTIONS] } } },
      {
        $facet: {
          byAction: [{ $group: { _id: '$action', count: { $sum: 1 } } }],
          suppressedByReason: [
            { $match: { action: 'email_suppressed' } },
            { $group: { _id: '$metadata.reason', count: { $sum: 1 } } },
          ],
        },
      },
    ]),
    Suppression.aggregate<CountRow>([{ $group: { _id: '$reason', count: { $sum: 1 } } }]),
    Suppression.countDocuments({}),
  ]);

  const facets = activityRows[0];

  const byAction = zeroFilled(EMAIL_ACTIONS);
  applyCounts(byAction, facets?.byAction);

  const suppressedByReason: Record<string, number> = zeroFilled(DENY_REASONS);
  applyCounts(suppressedByReason, facets?.suppressedByReason);

  const suppressionListByReason = zeroFilled(SUPPRESSION_REASONS);
  applyCounts(suppressionListByReason, suppressionRows);

  return { byAction, suppressedByReason, suppressionListSize, suppressionListByReason };
}

/* ------------------------------------------------------------------ *
 * Queue health
 * ------------------------------------------------------------------ */

export type QueueHealth = {
  total: number;
  byStatus: Record<JobStatus, number>;
  /**
   * Age of the oldest job still waiting, measured from when it was enqueued.
   * **Null when nothing is pending** — 0 would read as "the queue is completely
   * current", which is a claim an empty queue cannot support.
   */
  oldestPendingAgeSeconds: number | null;
  oldestPendingCreatedAt: string | null;
};

export async function queueHealth(now: Date = new Date()): Promise<QueueHealth> {
  type Facets = {
    byStatus: CountRow[];
    total: { count: number }[];
    oldestPending: { createdAt: Date }[];
  };

  const rows = await QueueJob.aggregate<Facets>([
    {
      $facet: {
        total: [{ $count: 'count' }],
        byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
        oldestPending: [
          { $match: { status: 'pending' } },
          { $sort: { createdAt: 1 } },
          { $limit: 1 },
          { $project: { _id: 0, createdAt: 1 } },
        ],
      },
    },
  ]);

  const facets = rows[0];
  const byStatus = zeroFilled(JOB_STATUSES);
  applyCounts(byStatus, facets?.byStatus);

  const oldest = facets?.oldestPending[0]?.createdAt;
  const oldestPendingAgeSeconds =
    oldest instanceof Date ? Math.max(0, Math.floor((now.getTime() - oldest.getTime()) / 1000)) : null;

  return {
    total: facets?.total[0]?.count ?? 0,
    byStatus,
    oldestPendingAgeSeconds,
    oldestPendingCreatedAt: oldest instanceof Date ? oldest.toISOString() : null,
  };
}

/* ------------------------------------------------------------------ *
 * Activity
 * ------------------------------------------------------------------ */

export type ActivityWindow = { from: Date; to: Date };

export type ActivitySummary = {
  total: number;
  byAction: Record<ActivityAction, number>;
};

export async function activitySummary({ from, to }: ActivityWindow): Promise<ActivitySummary> {
  const rows = await LeadActivity.aggregate<CountRow>([
    { $match: { createdAt: { $gte: from, $lte: to } } },
    { $group: { _id: '$action', count: { $sum: 1 } } },
  ]);

  const byAction = zeroFilled(ACTIVITY_ACTIONS);
  applyCounts(byAction, rows);

  return { total: sumOf(byAction), byAction };
}

/* ------------------------------------------------------------------ *
 * Sequences
 * ------------------------------------------------------------------ */

const ENROLLMENT_COLLECTION = 'sequence_enrollments';
const SEND_COLLECTION = 'sequence_sends';

export type SequenceStats =
  | { available: false; reason: string }
  | {
      available: true;
      totalEnrollments: number;
      enrollmentsByStatus: Record<EnrollmentStatus, number>;
      totalSends: number;
      sendsByStatus: Record<SendStatus, number>;
    };

/**
 * Degrades honestly. The sequence module is owned by another agent and may not
 * be installed; when it is not, this says so instead of returning zeroes, which
 * would claim "nothing has been sent" when the truth is "nothing can tell us".
 *
 * Read through the raw driver on purpose: importing the sequence models would
 * couple this module to one that may not exist, and would register its schemas
 * as a side effect of asking whether they exist.
 */
export async function sequenceStats(): Promise<SequenceStats> {
  const db = mongoose.connection.db;
  if (!db) return { available: false, reason: 'database connection not ready' };

  // Registered models mean the module is loaded even before its first insert
  // creates a collection; the collection check covers the opposite case.
  const modelsRegistered =
    mongoose.models.SequenceEnrollment !== undefined && mongoose.models.SequenceSend !== undefined;

  let collectionsPresent = false;
  if (!modelsRegistered) {
    const found = await db
      .listCollections({ name: { $in: [ENROLLMENT_COLLECTION, SEND_COLLECTION] } })
      .toArray();
    collectionsPresent = found.length > 0;
  }

  if (!modelsRegistered && !collectionsPresent) {
    return { available: false, reason: 'sequence module not installed' };
  }

  const [enrollmentRows, sendRows] = await Promise.all([
    db.collection(ENROLLMENT_COLLECTION).aggregate<CountRow>([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).toArray(),
    db.collection(SEND_COLLECTION).aggregate<CountRow>([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]).toArray(),
  ]);

  const enrollmentsByStatus = zeroFilled(ENROLLMENT_STATUSES);
  applyCounts(enrollmentsByStatus, enrollmentRows);

  const sendsByStatus = zeroFilled(SEND_STATUSES);
  applyCounts(sendsByStatus, sendRows);

  return {
    available: true,
    totalEnrollments: sumOf(enrollmentsByStatus),
    enrollmentsByStatus,
    totalSends: sumOf(sendsByStatus),
    sendsByStatus,
  };
}

/* ------------------------------------------------------------------ *
 * Overview
 * ------------------------------------------------------------------ */

export type ReportingOverview = {
  leads: LeadTotals;
  conversion: ConversionStats;
  queue: QueueHealth;
};

/** One round trip for the dashboard header, so three widgets cannot disagree. */
export async function overview(): Promise<ReportingOverview> {
  const [leads, conversion, queue] = await Promise.all([leadTotals(), conversionStats(), queueHealth()]);
  return { leads, conversion, queue };
}

/* ------------------------------------------------------------------ *
 * Deliberately NOT implemented
 * ------------------------------------------------------------------ *
 *
 * - **Email open / click rates.** Nothing stores an open or a click: there is no
 *   tracking pixel, no link rewriting and no provider webhook in this codebase.
 *   A 0% open rate would be indistinguishable from "we never measured", so the
 *   metric is omitted entirely rather than reported as zero.
 * - **Bounce and complaint rates.** `emailStatus` records the current state of an
 *   address, but no collection records the bounce EVENT with its timestamp, so a
 *   rate over a window cannot be computed from stored data.
 * - **Revenue / pipeline value.** No lead field holds a deal value.
 * - **Forecasts, projections and period-over-period extrapolation.** Every number
 *   above is a count over documents that exist; projecting beyond them would be
 *   inventing data.
 * - **Time-to-first-response.** `firstTouchAt` is set at creation by the lead
 *   service, not when a human first replied, so differencing it would measure
 *   nothing and look like it measured something.
 */
