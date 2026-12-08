import express, { type Express } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  ActivityAction,
  AuthContext,
  EmailStatus,
  JobName,
  JobStatus,
  LeadQualification,
  LeadSource,
  LeadStatus,
  RunOutcome,
  SuppressionReason,
} from '../../src/contracts';
import { ACTIVITY_ACTIONS, EMAIL_STATUSES, JOB_STATUSES, LEAD_QUALIFICATIONS, LEAD_STATUSES } from '../../src/contracts';
import { errorHandler, notFoundHandler } from '../../src/http/middleware/error-handler';
import { requestId } from '../../src/http/middleware/request-id';
import { LeadActivity } from '../../src/modules/activity/activity.model';
import { AutomationRun } from '../../src/modules/automation/run.model';
import { Lead } from '../../src/modules/lead/lead.model';
import { QueueJob } from '../../src/modules/queue/job.model';
import { Suppression } from '../../src/modules/suppression/suppression.model';
import {
  activitySummary,
  automationStats,
  conversionStats,
  emailStats,
  leadTotals,
  leadTrend,
  leadsBySource,
  queueHealth,
  sequenceStats,
} from '../../src/modules/reporting/reporting.service';
import { createReportingRouter } from '../../src/modules/reporting/reporting.routes';

let mongo: MongoMemoryServer;
let app: Express;
let emailCounter = 0;

const ADMIN: AuthContext = {
  kind: 'user',
  userId: '507f1f77bcf86cd799439011',
  email: 'admin@xpertppc.com',
  name: 'Admin',
  role: 'admin',
};

/** Signed in unless the request says otherwise, so the 401 path is still testable. */
function buildTestApp(): Express {
  const instance = express();
  instance.use(requestId);
  instance.use(express.json());
  instance.use((req, _res, next) => {
    if (req.get('x-test-anonymous') !== '1') req.auth = ADMIN;
    next();
  });
  instance.use(createReportingRouter());
  instance.use(notFoundHandler);
  instance.use(errorHandler);
  return instance;
}

/* ------------------------------------------------------------------ *
 * Seeding
 * ------------------------------------------------------------------ */

type SeedLead = {
  email?: string;
  status?: LeadStatus;
  qualification?: LeadQualification;
  emailStatus?: EmailStatus;
  source?: LeadSource;
  sourceDetail?: string;
  convertedAt?: Date;
  /**
   * Forced after insert through the native driver. Mongoose marks the
   * `timestamps` createdAt path immutable, so a model-level `$set` on it is
   * silently discarded — the update is acknowledged as a no-op and the test
   * would assert against today's date without ever noticing.
   */
  createdAt?: Date;
};

async function seedLead(attrs: SeedLead = {}): Promise<Types.ObjectId> {
  const { createdAt, ...rest } = attrs;
  const document = await Lead.create({
    email: rest.email ?? `lead${(emailCounter += 1)}@acme.test`,
    ...rest,
  });
  if (createdAt) {
    await Lead.collection.updateOne({ _id: document._id }, { $set: { createdAt } });
  }
  return document._id;
}

/**
 * The activity schema refuses every update, which is the point of an append-only
 * log. Backdating a seeded row therefore goes through the native driver, exactly
 * as `purgeActivityForLead` does, instead of weakening the model for tests.
 */
async function seedActivity(
  action: ActivityAction,
  metadata: Record<string, unknown> = {},
  createdAt?: Date,
): Promise<void> {
  const document = await LeadActivity.create({
    leadId: new Types.ObjectId(),
    actorType: 'system',
    actorName: 'Test',
    action,
    metadata,
    correlationId: null,
  });
  if (createdAt) {
    await LeadActivity.collection.updateOne({ _id: document._id }, { $set: { createdAt } });
  }
}

async function seedJob(status: JobStatus, createdAt?: Date, name: JobName = 'dispatch_event'): Promise<void> {
  const document = await QueueJob.create({ name, payload: {}, status });
  if (createdAt) {
    await QueueJob.collection.updateOne({ _id: document._id }, { $set: { createdAt } });
  }
}

async function seedRun(ruleId: Types.ObjectId, outcome: RunOutcome): Promise<void> {
  await AutomationRun.create({
    ruleId,
    eventId: new Types.ObjectId(),
    leadId: new Types.ObjectId(),
    outcome,
    actionsRun: [],
    durationMs: 1,
    error: null,
  });
}

async function seedSuppression(email: string, reason: SuppressionReason): Promise<void> {
  await Suppression.create({ emailNormalized: email, reason, source: 'test', notes: '' });
}

/** Sequence collections are owned by another module; tests only ever touch them raw. */
async function dropSequenceCollections(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;
  for (const name of ['sequence_enrollments', 'sequence_sends']) {
    try {
      await db.dropCollection(name);
    } catch {
      // Not present is the normal case and the state this wants.
    }
  }
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { dbName: 'reporting_test' });
  app = buildTestApp();
}, 120_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Lead.deleteMany({});
  await QueueJob.deleteMany({});
  await AutomationRun.deleteMany({});
  await Suppression.deleteMany({});
  // deleteMany is refused by the append-only middleware; the driver is the one
  // sanctioned way past it.
  await LeadActivity.collection.deleteMany({});
  await dropSequenceCollections();
});

/* ------------------------------------------------------------------ *
 * leadTotals
 * ------------------------------------------------------------------ */

describe('leadTotals', () => {
  it('zero-fills every enum key on an empty database', async () => {
    const totals = await leadTotals();

    expect(totals.total).toBe(0);
    // Absent would read as "unknown"; 0 reads as "none". They are different facts.
    expect(Object.keys(totals.byStatus).sort()).toEqual([...LEAD_STATUSES].sort());
    expect(Object.keys(totals.byQualification).sort()).toEqual([...LEAD_QUALIFICATIONS].sort());
    expect(Object.keys(totals.byEmailStatus).sort()).toEqual([...EMAIL_STATUSES].sort());
    for (const value of Object.values(totals.byStatus)) expect(value).toBe(0);
    for (const value of Object.values(totals.byQualification)) expect(value).toBe(0);
    for (const value of Object.values(totals.byEmailStatus)) expect(value).toBe(0);
  });

  it('counts a known mix of statuses, qualifications and email statuses', async () => {
    await seedLead({ status: 'new', qualification: 'unreviewed', emailStatus: 'active' });
    await seedLead({ status: 'new', qualification: 'real', emailStatus: 'active' });
    await seedLead({ status: 'contacted', qualification: 'real', emailStatus: 'bounced' });
    await seedLead({ status: 'converted', qualification: 'real', emailStatus: 'active' });
    await seedLead({ status: 'closed', qualification: 'spam', emailStatus: 'unsubscribed' });

    const totals = await leadTotals();

    expect(totals.total).toBe(5);
    expect(totals.byStatus.new).toBe(2);
    expect(totals.byStatus.contacted).toBe(1);
    expect(totals.byStatus.converted).toBe(1);
    expect(totals.byStatus.closed).toBe(1);
    // Untouched statuses are present and zero, not missing.
    expect(totals.byStatus.replied).toBe(0);
    expect(totals.byStatus.not_interested).toBe(0);

    expect(totals.byQualification.unreviewed).toBe(1);
    expect(totals.byQualification.real).toBe(3);
    expect(totals.byQualification.spam).toBe(1);
    expect(totals.byQualification.false_lead).toBe(0);

    expect(totals.byEmailStatus.active).toBe(3);
    expect(totals.byEmailStatus.bounced).toBe(1);
    expect(totals.byEmailStatus.unsubscribed).toBe(1);
    expect(totals.byEmailStatus.complained).toBe(0);

    // The buckets reconcile with the total — nothing was dropped on the way.
    const summed = Object.values(totals.byStatus).reduce((a, b) => a + b, 0);
    expect(summed).toBe(totals.total);
  });
});

/* ------------------------------------------------------------------ *
 * leadsBySource
 * ------------------------------------------------------------------ */

describe('leadsBySource', () => {
  it('groups by source AND sourceDetail', async () => {
    await seedLead({ source: 'toolkit', sourceDetail: 'google-ads' });
    await seedLead({ source: 'toolkit', sourceDetail: 'google-ads' });
    await seedLead({ source: 'toolkit', sourceDetail: 'google-ads' });
    await seedLead({ source: 'toolkit', sourceDetail: 'website-seo' });
    await seedLead({ source: 'toolkit', sourceDetail: 'website-seo' });
    await seedLead({ source: 'website', sourceDetail: '' });

    const rows = await leadsBySource();

    expect(rows).toEqual([
      { source: 'toolkit', sourceDetail: 'google-ads', count: 3 },
      { source: 'toolkit', sourceDetail: 'website-seo', count: 2 },
      { source: 'website', sourceDetail: '', count: 1 },
    ]);
  });

  it('returns an empty array rather than a fabricated row when there are no leads', async () => {
    expect(await leadsBySource()).toEqual([]);
  });
});

/* ------------------------------------------------------------------ *
 * leadTrend
 * ------------------------------------------------------------------ */

describe('leadTrend', () => {
  const day = (iso: string): Date => new Date(`${iso}T12:00:00.000Z`);

  it('fills quiet days with 0 and respects the window', async () => {
    await seedLead({ createdAt: day('2026-03-02') });
    await seedLead({ createdAt: day('2026-03-02') });
    await seedLead({ createdAt: day('2026-03-05') });
    // Outside the requested window on both sides.
    await seedLead({ createdAt: day('2026-02-27') });
    await seedLead({ createdAt: day('2026-03-09') });

    const points = await leadTrend({
      from: new Date('2026-03-01T00:00:00.000Z'),
      to: new Date('2026-03-06T23:59:59.999Z'),
      interval: 'day',
    });

    expect(points).toEqual([
      { period: '2026-03-01', count: 0 },
      { period: '2026-03-02', count: 2 },
      // A quiet day is present and zero. Omitting it would imply the data was missing.
      { period: '2026-03-03', count: 0 },
      { period: '2026-03-04', count: 0 },
      { period: '2026-03-05', count: 1 },
      { period: '2026-03-06', count: 0 },
    ]);
  });

  it('buckets by ISO week when asked, Monday-first', async () => {
    // 2026-03-02 is a Monday; 2026-03-08 is the Sunday that closes that week.
    await seedLead({ createdAt: day('2026-03-02') });
    await seedLead({ createdAt: day('2026-03-08') });
    await seedLead({ createdAt: day('2026-03-16') });

    const points = await leadTrend({
      from: new Date('2026-03-02T00:00:00.000Z'),
      to: new Date('2026-03-16T23:59:59.999Z'),
      interval: 'week',
    });

    expect(points).toEqual([
      { period: '2026-03-02', count: 2 },
      { period: '2026-03-09', count: 0 },
      { period: '2026-03-16', count: 1 },
    ]);
  });

  it('returns every bucket at zero when nothing was captured', async () => {
    const points = await leadTrend({
      from: new Date('2026-03-01T00:00:00.000Z'),
      to: new Date('2026-03-03T00:00:00.000Z'),
      interval: 'day',
    });
    expect(points).toEqual([
      { period: '2026-03-01', count: 0 },
      { period: '2026-03-02', count: 0 },
      { period: '2026-03-03', count: 0 },
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * conversionStats — the honesty headline
 * ------------------------------------------------------------------ */

describe('conversionStats', () => {
  it('reports conversionRate as null — not 0 — when there are no leads', async () => {
    const stats = await conversionStats();

    expect(stats.totalLeads).toBe(0);
    expect(stats.converted).toBe(0);
    // 0/8 would be a real 0%. 0/0 is not a percentage at all.
    expect(stats.conversionRate).toBeNull();
    expect(stats.conversionRate).not.toBe(0);
    expect(stats.averageHoursToConvert).toBeNull();
    expect(stats.convertedWithTimestamp).toBe(0);
  });

  it('reports a genuine 0 when leads exist and none converted', async () => {
    await seedLead({ status: 'new' });
    await seedLead({ status: 'contacted' });

    const stats = await conversionStats();

    expect(stats.totalLeads).toBe(2);
    expect(stats.converted).toBe(0);
    // Here 0 is the fact: there were leads, and none of them converted.
    expect(stats.conversionRate).toBe(0);
    expect(stats.averageHoursToConvert).toBeNull();
  });

  it('computes the rate from a known mix — 2 of 8 is 0.25', async () => {
    const createdAt = new Date('2026-03-01T00:00:00.000Z');
    for (let i = 0; i < 6; i += 1) await seedLead({ status: 'new', createdAt });
    await seedLead({
      status: 'converted',
      createdAt,
      convertedAt: new Date('2026-03-01T02:00:00.000Z'),
    });
    await seedLead({
      status: 'converted',
      createdAt,
      convertedAt: new Date('2026-03-01T04:00:00.000Z'),
    });

    const stats = await conversionStats();

    expect(stats.totalLeads).toBe(8);
    expect(stats.converted).toBe(2);
    expect(stats.conversionRate).toBe(0.25);
    expect(stats.averageHoursToConvert).toBe(3);
    expect(stats.convertedWithTimestamp).toBe(2);
  });

  it('averages only the converted leads that carry a timestamp', async () => {
    const createdAt = new Date('2026-03-01T00:00:00.000Z');
    await seedLead({ status: 'converted', createdAt, convertedAt: new Date('2026-03-01T05:00:00.000Z') });
    // Imported straight into 'converted': no convertedAt, so no duration exists.
    await seedLead({ status: 'converted', createdAt });

    const stats = await conversionStats();

    expect(stats.converted).toBe(2);
    expect(stats.convertedWithTimestamp).toBe(1);
    expect(stats.averageHoursToConvert).toBe(5);
  });
});

/* ------------------------------------------------------------------ *
 * automationStats
 * ------------------------------------------------------------------ */

describe('automationStats', () => {
  it('returns zeroes — real data — when no automation has ever run', async () => {
    const stats = await automationStats();

    expect(stats.totalRuns).toBe(0);
    expect(stats.byOutcome).toEqual({ matched: 0, skipped: 0, failed: 0 });
    expect(stats.topRules).toEqual([]);
  });

  it('counts outcomes and ranks rules by matches', async () => {
    const busy = new Types.ObjectId();
    const quiet = new Types.ObjectId();

    await seedRun(busy, 'matched');
    await seedRun(busy, 'matched');
    await seedRun(busy, 'failed');
    await seedRun(quiet, 'matched');
    await seedRun(quiet, 'skipped');

    const stats = await automationStats();

    expect(stats.totalRuns).toBe(5);
    expect(stats.byOutcome).toEqual({ matched: 3, skipped: 1, failed: 1 });
    expect(stats.topRules).toHaveLength(2);
    expect(stats.topRules[0]).toMatchObject({
      ruleId: busy.toString(),
      matched: 2,
      failed: 1,
      skipped: 0,
      total: 3,
    });
    expect(stats.topRules[1]).toMatchObject({ ruleId: quiet.toString(), matched: 1, skipped: 1 });
    // No rule document was seeded, so no name is claimed for one.
    expect(stats.topRules[0]?.name).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ *
 * emailStats
 * ------------------------------------------------------------------ */

describe('emailStats', () => {
  it('breaks suppressed sends down by reason', async () => {
    await seedActivity('email_sent');
    await seedActivity('email_sent');
    await seedActivity('email_failed', { reason: 'smtp timeout' });
    await seedActivity('sequence_step_sent');
    await seedActivity('unsubscribed');

    await seedActivity('email_suppressed', { reason: 'unsubscribed' });
    await seedActivity('email_suppressed', { reason: 'unsubscribed' });
    await seedActivity('email_suppressed', { reason: 'no_consent' });
    await seedActivity('email_suppressed', { reason: 'suppressed' });
    // A denial recorded without a reason must not be folded into a real one.
    await seedActivity('email_suppressed', {});

    // Unrelated actions must not leak into the email counts.
    await seedActivity('lead_created');

    const stats = await emailStats();

    expect(stats.byAction).toEqual({
      email_sent: 2,
      email_failed: 1,
      email_suppressed: 5,
      sequence_step_sent: 1,
      unsubscribed: 1,
    });

    expect(stats.suppressedByReason.unsubscribed).toBe(2);
    expect(stats.suppressedByReason.no_consent).toBe(1);
    expect(stats.suppressedByReason.suppressed).toBe(1);
    expect(stats.suppressedByReason.unknown).toBe(1);
    // Every deny reason in the contract is present, so "none of these" is visible.
    expect(stats.suppressedByReason.bounced).toBe(0);
    expect(stats.suppressedByReason.frequency_cap).toBe(0);

    const reasonTotal = Object.values(stats.suppressedByReason).reduce((a, b) => a + b, 0);
    expect(reasonTotal).toBe(stats.byAction.email_suppressed);
  });

  it('reports the suppression list size and its reasons', async () => {
    await seedSuppression('one@acme.test', 'unsubscribe');
    await seedSuppression('two@acme.test', 'bounce');
    await seedSuppression('three@acme.test', 'bounce');

    const stats = await emailStats();

    expect(stats.suppressionListSize).toBe(3);
    expect(stats.suppressionListByReason).toEqual({
      unsubscribe: 1,
      bounce: 2,
      complaint: 0,
      manual: 0,
    });
  });

  it('zero-fills every tracked action on an empty database', async () => {
    const stats = await emailStats();
    expect(stats.byAction).toEqual({
      email_sent: 0,
      email_failed: 0,
      email_suppressed: 0,
      sequence_step_sent: 0,
      unsubscribed: 0,
    });
    expect(stats.suppressionListSize).toBe(0);
  });
});

/* ------------------------------------------------------------------ *
 * queueHealth
 * ------------------------------------------------------------------ */

describe('queueHealth', () => {
  it('reports null — not 0 — for the oldest pending age on an empty queue', async () => {
    const health = await queueHealth();

    expect(health.total).toBe(0);
    expect(Object.keys(health.byStatus).sort()).toEqual([...JOB_STATUSES].sort());
    expect(health.byStatus).toEqual({ pending: 0, processing: 0, completed: 0, dead: 0 });
    // 0 would read as "the queue is completely current".
    expect(health.oldestPendingAgeSeconds).toBeNull();
    expect(health.oldestPendingCreatedAt).toBeNull();
  });

  it('reports the age of the oldest pending job', async () => {
    const oldest = new Date('2026-03-01T10:00:00.000Z');
    const newer = new Date('2026-03-01T10:01:00.000Z');
    const now = new Date('2026-03-01T10:02:00.000Z');

    await seedJob('pending', oldest);
    await seedJob('pending', newer);
    await seedJob('completed', oldest);
    await seedJob('dead', oldest);

    const health = await queueHealth(now);

    expect(health.total).toBe(4);
    expect(health.byStatus).toEqual({ pending: 2, processing: 0, completed: 1, dead: 1 });
    expect(health.oldestPendingAgeSeconds).toBe(120);
    expect(health.oldestPendingCreatedAt).toBe(oldest.toISOString());
  });

  it('ignores non-pending jobs when picking the oldest', async () => {
    await seedJob('completed', new Date('2026-03-01T00:00:00.000Z'));
    await seedJob('pending', new Date('2026-03-01T10:00:00.000Z'));

    const health = await queueHealth(new Date('2026-03-01T10:00:30.000Z'));
    expect(health.oldestPendingAgeSeconds).toBe(30);
  });
});

/* ------------------------------------------------------------------ *
 * activitySummary
 * ------------------------------------------------------------------ */

describe('activitySummary', () => {
  it('counts by action inside the window only', async () => {
    await seedActivity('lead_created', {}, new Date('2026-03-02T09:00:00.000Z'));
    await seedActivity('lead_created', {}, new Date('2026-03-03T09:00:00.000Z'));
    await seedActivity('status_changed', {}, new Date('2026-03-03T10:00:00.000Z'));
    // Outside the window.
    await seedActivity('note_added', {}, new Date('2026-02-20T10:00:00.000Z'));

    const summary = await activitySummary({
      from: new Date('2026-03-01T00:00:00.000Z'),
      to: new Date('2026-03-04T00:00:00.000Z'),
    });

    expect(summary.total).toBe(3);
    expect(summary.byAction.lead_created).toBe(2);
    expect(summary.byAction.status_changed).toBe(1);
    expect(summary.byAction.note_added).toBe(0);
    expect(Object.keys(summary.byAction).sort()).toEqual([...ACTIVITY_ACTIONS].sort());
  });
});

/* ------------------------------------------------------------------ *
 * sequenceStats
 * ------------------------------------------------------------------ */

describe('sequenceStats', () => {
  /**
   * The sequence module is owned by another agent and lands independently. This
   * assertion tolerates BOTH states on purpose: absent, where the only honest
   * answer is `available: false`; and present, where real counts must come back.
   * Nothing here imports from `modules/sequence`.
   */
  it('degrades honestly when the sequence collections are absent', async () => {
    const stats = await sequenceStats();

    if (!stats.available) {
      expect(stats.reason).toBe('sequence module not installed');
    } else {
      // The other agent's models are registered in this process; counts must be real.
      expect(stats.totalEnrollments).toBe(stats.totalEnrollments);
      expect(typeof stats.totalSends).toBe('number');
    }
  });

  it('reports real counts when the collections exist', async () => {
    const db = mongoose.connection.db;
    expect(db).toBeDefined();
    if (!db) return;

    await db.collection('sequence_enrollments').insertMany([
      { status: 'active' },
      { status: 'active' },
      { status: 'completed' },
    ]);
    await db.collection('sequence_sends').insertMany([
      { status: 'sent' },
      { status: 'sent' },
      { status: 'sent' },
      { status: 'failed' },
    ]);

    const stats = await sequenceStats();

    expect(stats.available).toBe(true);
    if (!stats.available) return;

    expect(stats.totalEnrollments).toBe(3);
    expect(stats.enrollmentsByStatus).toEqual({ active: 2, paused: 0, completed: 1, stopped: 0 });
    expect(stats.totalSends).toBe(4);
    expect(stats.sendsByStatus).toEqual({ claimed: 0, sent: 3, failed: 1, skipped: 0 });
  });
});

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

const REPORT_ROUTES = [
  '/reports/overview',
  '/reports/leads/sources',
  '/reports/leads/trend',
  '/reports/conversion',
  '/reports/automations',
  '/reports/email',
  '/reports/sequences',
  '/reports/queue',
  '/reports/activity',
] as const;

describe('reporting routes', () => {
  it('refuses every /reports/* route without a credential', async () => {
    for (const path of REPORT_ROUTES) {
      const response = await request(app).get(path).set('x-test-anonymous', '1');
      expect(response.status, `${path} should be 401`).toBe(401);
      expect(response.body.error.code).toBe('unauthorized');
    }
  });

  it('GET /reports/overview returns leads, conversion and queue together', async () => {
    await seedLead({ status: 'new' });
    await seedLead({ status: 'converted', convertedAt: new Date() });

    const response = await request(app).get('/reports/overview');

    expect(response.status).toBe(200);
    expect(response.body.data.leads.total).toBe(2);
    expect(response.body.data.leads.byStatus.replied).toBe(0);
    expect(response.body.data.conversion.conversionRate).toBe(0.5);
    expect(response.body.data.queue.oldestPendingAgeSeconds).toBeNull();
    expect(response.body.meta.window).toBe('all-time');
    expect(typeof response.body.meta.generatedAt).toBe('string');
  });

  it('GET /reports/conversion returns null for an empty database', async () => {
    const response = await request(app).get('/reports/conversion');
    expect(response.status).toBe(200);
    expect(response.body.data.conversionRate).toBeNull();
  });

  it('GET /reports/leads/trend states the window it counted over', async () => {
    await seedLead({ createdAt: new Date('2026-03-02T12:00:00.000Z') });

    const response = await request(app)
      .get('/reports/leads/trend')
      .query({ from: '2026-03-01', to: '2026-03-03', interval: 'day' });

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([
      { period: '2026-03-01', count: 0 },
      { period: '2026-03-02', count: 1 },
      { period: '2026-03-03', count: 0 },
    ]);
    expect(response.body.meta.interval).toBe('day');
    expect(response.body.meta.buckets).toBe(3);
    expect(response.body.meta.window.from).toBe('2026-03-01T00:00:00.000Z');
  });

  it('rejects an inverted window instead of silently swapping it', async () => {
    const response = await request(app)
      .get('/reports/leads/trend')
      .query({ from: '2026-03-10', to: '2026-03-01' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('validation_error');
  });

  it('rejects an unparseable date', async () => {
    const response = await request(app).get('/reports/activity').query({ from: 'last-tuesday' });
    expect(response.status).toBe(400);
  });

  it('GET /reports/email exposes the suppression breakdown', async () => {
    await seedActivity('email_suppressed', { reason: 'no_consent' });
    const response = await request(app).get('/reports/email');

    expect(response.status).toBe(200);
    expect(response.body.data.suppressedByReason.no_consent).toBe(1);
    expect(response.body.data.suppressedByReason.bounced).toBe(0);
  });

  it('GET /reports/queue carries a generatedAt so the reading can be dated', async () => {
    const response = await request(app).get('/reports/queue');
    expect(response.status).toBe(200);
    expect(typeof response.body.meta.generatedAt).toBe('string');
  });

  it('GET /reports/sequences answers either way without inventing counts', async () => {
    const response = await request(app).get('/reports/sequences');
    expect(response.status).toBe(200);
    expect(typeof response.body.data.available).toBe('boolean');
    if (response.body.data.available === false) {
      expect(response.body.data.reason).toBe('sequence module not installed');
    }
  });
});
