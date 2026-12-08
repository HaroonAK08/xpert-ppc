import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type Express } from 'express';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AutomationAction, MailProvider, OutboundEmail, SendResult, SequenceStep } from '../../src/contracts';
import { DEFAULT_MAX_ATTEMPTS } from '../../src/contracts';
import { setMailProvider } from '../../src/infra/mail';
import { errorHandler, notFoundHandler } from '../../src/http/middleware/error-handler';
import { requestId } from '../../src/http/middleware/request-id';
import { LeadActivity } from '../../src/modules/activity';
import {
  AutomationRule,
  AutomationRun,
  createDefaultAutomationService,
  dispatchPendingEvents,
  ensureAutomationIndexes,
} from '../../src/modules/automation';
import { CaptureIdempotency } from '../../src/modules/capture/capture.service';
import { createCaptureRouter } from '../../src/modules/capture/capture.routes';
import * as eventStore from '../../src/modules/event';
import { EventOutbox, append, claimBatch, ensureEventIndexes, recoverStuckEvents } from '../../src/modules/event';
import { Lead } from '../../src/modules/lead';
import { MongoQueue, QueueJob, ensureJobIndexes } from '../../src/modules/queue';
import {
  MAX_STEP_ATTEMPTS,
  Sequence,
  SequenceEnrollment,
  SequenceSend,
  enroll,
  ensureSequenceIndexes,
  processDueSteps,
} from '../../src/modules/sequence';
import { Suppression, isSuppressed, suppress } from '../../src/modules/suppression';
import { applyUnsubscribe } from '../../src/modules/mail';

/**
 * INDEPENDENT RELIABILITY AUDIT.
 *
 * Nothing here trusts a comment, PROGRESS.md or an existing test. Every
 * guarantee is attacked: concurrency is real `Promise.all` concurrency, crashes
 * are simulated by leaving rows in the state a SIGKILL would leave them, leases
 * are expired by rewriting `lockedUntil` into the past, and indexes are read
 * back out of the live database with `collection.indexes()` rather than read off
 * the schema source.
 *
 * Where a test documents a DEFECT it asserts the ACTUAL behaviour and says so,
 * so the suite stays green and the defect stays visible. Each one is marked
 * `// DEFECT:` and reproduced in the audit report.
 */

let memory: MongoMemoryServer;
const SRC = resolve(__dirname, '../../src');

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

type FakeProvider = MailProvider & {
  calls: OutboundEmail[];
  failWith: string | null;
  /** Runs immediately before the provider accepts/refuses the message. */
  beforeSend: (() => Promise<void>) | null;
};

function fakeProvider(): FakeProvider {
  const provider: FakeProvider = {
    name: 'fake',
    calls: [],
    failWith: null,
    beforeSend: null,
    isConfigured: () => true,
    async send(email: OutboundEmail): Promise<SendResult> {
      if (provider.beforeSend) await provider.beforeSend();
      provider.calls.push(email);
      if (provider.failWith) {
        return { sent: false, reason: provider.failWith, retryable: true, provider: 'fake' };
      }
      return { sent: true, messageId: `fake-${provider.calls.length}`, provider: 'fake' };
    },
  };
  return provider;
}

let provider: FakeProvider;

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await sleep(10);
  }
}

/** The live index names on a collection — the database's answer, not the schema's. */
async function indexNames(collection: mongoose.Collection): Promise<string[]> {
  const indexes = (await collection.indexes()) as Array<{ name?: string }>;
  return indexes.map((index) => index.name ?? '').filter(Boolean);
}

async function indexByKey(
  collection: mongoose.Collection,
  key: Record<string, number>,
): Promise<{ name?: string; unique?: boolean; sparse?: boolean; key: Record<string, number> } | undefined> {
  const indexes = (await collection.indexes()) as Array<{
    name?: string;
    unique?: boolean;
    sparse?: boolean;
    key: Record<string, number>;
  }>;
  const wanted = JSON.stringify(key);
  return indexes.find((index) => JSON.stringify(index.key) === wanted);
}

let emailCounter = 0;

async function makeLead(overrides: Record<string, unknown> = {}): Promise<string> {
  emailCounter += 1;
  const lead = await Lead.create({
    name: 'Audit Subject',
    email: `audit+${emailCounter}@example.test`,
    source: 'website',
    emailStatus: 'active',
    ...overrides,
  });
  return lead._id.toString();
}

function steps(...delays: number[]): SequenceStep[] {
  return delays.map((delayHours, index) => ({
    delayHours,
    subject: `Step ${index}`,
    body: `Body of step ${index}.`,
  }));
}

async function makeSequence(
  overrides: { purpose?: 'transactional' | 'marketing'; steps?: SequenceStep[]; enabled?: boolean } = {},
): Promise<string> {
  const sequence = await Sequence.create({
    name: 'Audit sequence',
    description: '',
    purpose: overrides.purpose ?? 'transactional',
    steps: overrides.steps ?? steps(0, 24),
    enabled: overrides.enabled ?? true,
    createdBy: null,
  });
  return sequence._id.toString();
}

async function enrollDue(sequenceId: string, leadId: string): Promise<string> {
  const result = await enroll(sequenceId, leadId);
  if (!result.ok) throw new Error(`enroll refused: ${result.reason}`);
  await SequenceEnrollment.updateOne(
    { _id: new Types.ObjectId(result.enrollment.id) },
    { $set: { nextSendAt: new Date(Date.now() - 1_000), lockedUntil: null, lockedBy: null } },
  ).exec();
  return result.enrollment.id;
}

async function seedPendingEvents(count: number): Promise<void> {
  const rows = Array.from({ length: count }, (_, index) => ({
    name: 'lead.created' as const,
    payload: { leadId: new Types.ObjectId().toString(), source: 'website', sourceDetail: `seed-${index}` },
    depth: 0,
    correlationId: null,
    status: 'pending' as const,
    attempts: 0,
    nextAttemptAt: new Date(Date.now() - 1_000),
    lastError: null,
    occurredAt: new Date(),
    processedAt: null,
  }));
  await EventOutbox.collection.insertMany(rows);
}

/* ------------------------------------------------------------------ *
 * Lifecycle
 * ------------------------------------------------------------------ */

const startedQueues: MongoQueue[] = [];

function makeQueue(options: ConstructorParameters<typeof MongoQueue>[0] = {}): MongoQueue {
  const queue = new MongoQueue({ tickMs: 5, batchSize: 10, drainTimeoutMs: 500, ...options });
  startedQueues.push(queue);
  return queue;
}

let app: Express;

beforeAll(async () => {
  memory = await MongoMemoryServer.create();
  await mongoose.connect(memory.getUri(), { dbName: 'lead_engine_reliability_audit' });

  // Every guarantee under audit rests on an index. Build them all first so a
  // failure is a real failure and not a race with an index that is still being
  // created.
  await Promise.all([
    ensureEventIndexes(),
    ensureJobIndexes(),
    ensureSequenceIndexes(),
    ensureAutomationIndexes(),
    Lead.syncIndexes(),
    LeadActivity.syncIndexes(),
    Suppression.syncIndexes(),
    CaptureIdempotency.syncIndexes(),
  ]);

  app = express();
  app.use(requestId);
  app.use(express.json());
  // A pass-through limiter: the rate limiter is not what is under audit here and
  // two concurrent requests must both reach the service.
  app.use(createCaptureRouter({ limiter: (_req, _res, next) => next() }));
  app.use(notFoundHandler);
  app.use(errorHandler);
}, 180_000);

afterAll(async () => {
  setMailProvider(null);
  await mongoose.disconnect();
  await memory.stop();
});

beforeEach(async () => {
  await Promise.all([
    Lead.collection.deleteMany({}),
    LeadActivity.collection.deleteMany({}),
    EventOutbox.collection.deleteMany({}),
    QueueJob.collection.deleteMany({}),
    Sequence.collection.deleteMany({}),
    SequenceEnrollment.collection.deleteMany({}),
    SequenceSend.collection.deleteMany({}),
    AutomationRule.collection.deleteMany({}),
    AutomationRun.collection.deleteMany({}),
    Suppression.collection.deleteMany({}),
    CaptureIdempotency.collection.deleteMany({}),
  ]);
  provider = fakeProvider();
  setMailProvider(provider);
});

afterEach(async () => {
  await Promise.all(startedQueues.splice(0).map((queue) => queue.stop()));
});

/* ================================================================== *
 * 1. DUPLICATE CAPTURE
 * ================================================================== */

describe('audit 1 — duplicate capture', () => {
  const body = {
    name: 'Ada Lovelace',
    email: 'ada@analytical.test',
    company: 'Analytical Engines',
    message: 'Audit me.',
    sourceTool: 'google-ads',
  };

  function post(key?: string) {
    const pending = request(app).post('/capture').set('user-agent', 'audit').send(body);
    return key ? pending.set('idempotency-key', key) : pending;
  }

  it('the Idempotency-Key index exists in the DATABASE, unique, on {key:1}', async () => {
    const index = await indexByKey(CaptureIdempotency.collection, { key: 1 });
    expect(index).toBeDefined();
    expect(index?.unique).toBe(true);
  });

  it('CONCURRENT identical Idempotency-Key produces exactly ONE lead', async () => {
    const [first, second] = await Promise.all([post('concurrent-key'), post('concurrent-key')]);

    const leads = await Lead.find({}).lean().exec();
    // The guarantee that actually matters, and it holds: the `$setOnInsert`
    // upsert in capture.service.ts#reserve is a single atomic write, so only one
    // of the two callers is ever told `reserved`.
    expect(leads).toHaveLength(1);

    const statuses = [first.status, second.status].sort((a, b) => a - b);

    // DEFECT: the loser of the race is told 409 Conflict, not given the lead.
    // `reserve` returns `in_progress` because the winner has not written
    // `leadId` yet, and capture.service.ts:207-209 throws ConflictError. A
    // client that fires a retry before the first request finishes therefore gets
    // an error for a submission that SUCCEEDED. Asserting the real behaviour:
    // exactly one 2xx and one 409, never two 2xx.
    expect(statuses).toEqual([201, 409]);

    const succeeded = [first, second].filter((response) => response.status < 300);
    expect(succeeded).toHaveLength(1);
  });

  it('SEQUENTIAL identical Idempotency-Key replays the first lead with 200 + idempotent:true', async () => {
    const first = await post('sequential-key');
    expect(first.status).toBe(201);

    const second = await post('sequential-key');
    expect(second.status).toBe(200);
    expect(second.body.meta?.idempotent).toBe(true);
    expect(second.body.data.id).toBe(first.body.data.id);

    expect(await Lead.countDocuments({})).toBe(1);
  });

  it('the same email with NO Idempotency-Key creates TWO leads — documented intent, not a bug', async () => {
    const first = await post();
    const second = await post();
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.data.id).not.toBe(second.body.data.id);

    const leads = await Lead.find({}).lean().exec();
    expect(leads).toHaveLength(2);

    // Both carry the same dedupe fold, so they are *findable* as duplicates…
    expect(new Set(leads.map((lead) => lead.emailNormalized)).size).toBe(1);

    // …but nothing in the database refuses them. There is NO unique index on
    // email or emailNormalized — only `{emailNormalized:1, createdAt:-1}`, a
    // plain lookup index. Verified against the live collection, not the schema.
    const fold = await indexByKey(Lead.collection, { emailNormalized: 1, createdAt: -1 });
    expect(fold).toBeDefined();
    expect(fold?.unique).toBeFalsy();

    const names = await indexNames(Lead.collection);
    const uniqueIndexes = (await Lead.collection.indexes()) as Array<{ key: Record<string, number>; unique?: boolean }>;
    const uniqueOnEmail = uniqueIndexes.filter(
      (index) => index.unique && ('email' in index.key || 'emailNormalized' in index.key),
    );
    expect(uniqueOnEmail).toEqual([]);
    expect(names).toContain('_id_');
  });

  it('a failed create releases the key, so a retry is not blocked for 24h', async () => {
    // externalId collision is the one create-time refusal the service raises.
    await post();
    const lead = await Lead.findOne({}).lean().exec();
    await Lead.updateOne({ _id: lead?._id }, { $set: { externalId: 'dup-ext' } }).exec();

    const failing = await request(app)
      .post('/capture')
      .set('idempotency-key', 'release-me')
      .send({ ...body, externalId: 'dup-ext' });
    expect(failing.status).toBeGreaterThanOrEqual(400);

    // The key is gone: a corrected retry can reuse it.
    expect(await CaptureIdempotency.countDocuments({ key: 'release-me' })).toBe(0);
  });
});

/* ================================================================== *
 * 2. OUTBOX
 * ================================================================== */

describe('audit 2 — event outbox', () => {
  it('two PARALLEL claimBatch calls split the work with zero overlap AND both get work', async () => {
    await seedPendingEvents(24);

    const [left, right] = await Promise.all([claimBatch(12, 'worker-a'), claimBatch(12, 'worker-b')]);
    const leftIds = left.map((event) => event.id);
    const rightIds = right.map((event) => event.id);

    // No overlap.
    const overlap = leftIds.filter((id) => rightIds.includes(id));
    expect(overlap).toEqual([]);

    // Nothing lost or duplicated.
    expect(new Set([...leftIds, ...rightIds]).size).toBe(24);
    expect(leftIds.length + rightIds.length).toBe(24);

    // BOTH workers actually got work. A 24/0 split would satisfy a naive
    // "no duplicates" assertion while proving nothing about concurrency.
    expect(leftIds.length).toBeGreaterThan(0);
    expect(rightIds.length).toBeGreaterThan(0);

    expect(await EventOutbox.countDocuments({ status: 'processing' })).toBe(24);
    expect(await EventOutbox.countDocuments({ status: 'pending' })).toBe(0);
  });

  it('the claim is atomic: 8 parallel claimers over 40 events never double-claim', async () => {
    await seedPendingEvents(40);

    const batches = await Promise.all(Array.from({ length: 8 }, (_, i) => claimBatch(10, `worker-${i}`)));
    const all = batches.flatMap((batch) => batch.map((event) => event.id));

    expect(all.length).toBe(40);
    expect(new Set(all).size).toBe(40);
    expect(batches.filter((batch) => batch.length > 0).length).toBeGreaterThan(1);
  });

  it('FIXED: an event abandoned by a dead worker is reclaimed, not lost', async () => {
    await seedPendingEvents(1);
    const [claimed] = await claimBatch(1, 'worker-that-dies');
    expect(claimed).toBeDefined();

    // Exactly the state a SIGKILLed worker leaves behind: claimed, status
    // flipped, never settled. Previously this row was stranded forever, because
    // the claim filter only looked at `pending` and nothing moved it back.
    const stuck = await EventOutbox.findById(claimed!.id).lean().exec();
    expect(stuck?.status).toBe('processing');
    expect(stuck?.lockedBy).toBe('worker-that-dies');
    expect(stuck?.lockedUntil).toBeInstanceOf(Date);

    // While the lease is live, nobody else takes it.
    expect(await claimBatch(10, 'worker-b')).toEqual([]);

    // Once it lapses, the next claim reclaims it — this is the recovery path.
    await EventOutbox.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(claimed!.id) },
      { $set: { lockedUntil: new Date(Date.now() - 1000) } },
    );
    const reclaimed = await claimBatch(10, 'worker-b');
    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0]?.id).toBe(claimed!.id);
  });

  it('FIXED: the boot sweep releases outbox orphans, as it does for jobs', async () => {
    await seedPendingEvents(1);
    const [claimed] = await claimBatch(1, 'dead-worker');
    await EventOutbox.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(claimed!.id) },
      { $set: { lockedUntil: new Date(Date.now() - 1000) } },
    );

    expect(await recoverStuckEvents()).toEqual({ released: 1 });
    expect((await EventOutbox.findById(claimed!.id).lean())?.status).toBe('pending');

    // The worker runs this at boot alongside the queue's own sweep.
    // Both sweeps live in the shared runtime now, which the API process and the
    // standalone worker both start.
    const runtimeSource = readFileSync(resolve(SRC, 'engine-runtime.ts'), 'utf8');
    expect(runtimeSource).toContain('queue.recoverStuck()');
    expect(runtimeSource).toContain('recoverStuckEvents()');
  });

  it('a dedupeKey event is deduped by a REAL unique sparse index, verified in the DB', async () => {
    const index = await indexByKey(EventOutbox.collection, { dedupeKey: 1 });
    expect(index).toBeDefined();
    expect(index?.unique).toBe(true);
    // Sparse, not partial: this is the distinction the field's own comment
    // depends on, and it is the live index that decides.
    expect(index?.sparse).toBe(true);

    const payload = { leadId: new Types.ObjectId().toString(), source: 'website', sourceDetail: 'dedupe' };
    const [a, b] = await Promise.all([
      append('lead.created', payload, { dedupeKey: 'same-key' }),
      append('lead.created', payload, { dedupeKey: 'same-key' }),
    ]);

    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a).toBe(b);
    expect(await EventOutbox.countDocuments({ dedupeKey: 'same-key' })).toBe(1);
  });

  it('keyless events OMIT dedupeKey (absent, not null) so the sparse index skips them', async () => {
    const payload = { leadId: new Types.ObjectId().toString(), source: 'website', sourceDetail: 'keyless' };
    const ids = await Promise.all(Array.from({ length: 30 }, () => append('lead.created', payload)));

    expect(ids.every((id) => id !== null)).toBe(true);
    expect(new Set(ids).size).toBe(30);
    expect(await EventOutbox.countDocuments({})).toBe(30);

    // ABSENT, not null. A sparse unique index skips absent fields only; a stored
    // null would make every keyless row collide with every other.
    expect(await EventOutbox.collection.countDocuments({ dedupeKey: { $exists: true } })).toBe(0);
    expect(await EventOutbox.collection.countDocuments({ dedupeKey: null })).toBe(30);
  });

  it('an exhausted event stays `failed` and inspectable, never deleted', async () => {
    await seedPendingEvents(1);
    const [claimed] = await claimBatch(1);
    for (let attempt = 0; attempt < DEFAULT_MAX_ATTEMPTS + 1; attempt += 1) {
      await eventStore.markFailed(claimed!.id, new Error('provider exploded'), new Date(Date.now() - 1_000));
    }
    const row = await EventOutbox.findById(claimed!.id).lean().exec();
    expect(row).not.toBeNull();
    expect(row?.status).toBe('failed');
    expect(row?.lastError).toContain('provider exploded');
    expect(await claimBatch(10)).toEqual([]);
  });
});

/* ================================================================== *
 * 3. DISPATCHER
 * ================================================================== */

describe('audit 3 — automation dispatcher', () => {
  async function makeRule(actions: AutomationAction[], overrides: Record<string, unknown> = {}): Promise<string> {
    const rule = await AutomationRule.create({
      name: 'Audit rule',
      description: '',
      trigger: 'lead.created',
      conditions: [],
      actions,
      enabled: true,
      order: 0,
      runOncePerLead: false,
      createdBy: null,
      ...overrides,
    });
    return rule._id.toString();
  }

  const EMAIL_ACTION: AutomationAction = {
    type: 'send_email',
    subject: 'Welcome',
    body: 'Hello there.',
    purpose: 'transactional',
  };

  async function emailsSentTo(leadId: string): Promise<number> {
    return LeadActivity.countDocuments({ leadId: new Types.ObjectId(leadId), action: 'email_sent' }).exec();
  }

  it('the AutomationRun unique index {ruleId:1,eventId:1} EXISTS in the database', async () => {
    const index = await indexByKey(AutomationRun.collection, { ruleId: 1, eventId: 1 });
    expect(index).toBeDefined();
    expect(index?.unique).toBe(true);
    // Not sparse and not partial: both fields are required, so every row
    // participates. A sparse index here would silently exempt rows.
    expect(index?.sparse).toBeFalsy();
  });

  it('re-dispatching the SAME event does not re-run the actions', async () => {
    const leadId = await makeLead();
    await makeRule([EMAIL_ACTION]);
    const eventId = await append('lead.created', { leadId, source: 'website', sourceDetail: 'audit' });
    expect(eventId).not.toBeNull();

    const service = createDefaultAutomationService();
    const first = await dispatchPendingEvents(10, service);
    expect(first.dispatched).toBe(1);
    expect(await emailsSentTo(leadId)).toBe(1);
    expect(provider.calls).toHaveLength(1);

    // Simulate the crash-and-redeliver: the row goes back to pending exactly as
    // `markFailed` with a retry time would leave it.
    await EventOutbox.updateOne(
      { _id: new Types.ObjectId(eventId!) },
      { $set: { status: 'pending', nextAttemptAt: new Date(Date.now() - 1_000) } },
    ).exec();

    const second = await dispatchPendingEvents(10, service);
    expect(second.claimed).toBe(1);

    // The index refused the second run row, so nothing executed again.
    expect(await emailsSentTo(leadId)).toBe(1);
    expect(provider.calls).toHaveLength(1);
    expect(await AutomationRun.countDocuments({ eventId: new Types.ObjectId(eventId!) })).toBe(1);
  });

  it('MUTATION PROOF: with the unique index DROPPED the same event sends twice', async () => {
    const leadId = await makeLead();
    await makeRule([EMAIL_ACTION]);
    const eventId = await append('lead.created', { leadId, source: 'website', sourceDetail: 'mutation' });
    const service = createDefaultAutomationService();

    await dispatchPendingEvents(10, service);
    expect(await emailsSentTo(leadId)).toBe(1);

    const index = await indexByKey(AutomationRun.collection, { ruleId: 1, eventId: 1 });
    expect(index?.name).toBeDefined();
    await AutomationRun.collection.dropIndex(index!.name!);
    try {
      await EventOutbox.updateOne(
        { _id: new Types.ObjectId(eventId!) },
        { $set: { status: 'pending', nextAttemptAt: new Date(Date.now() - 1_000) } },
      ).exec();
      await dispatchPendingEvents(10, service);

      // The guard is the index and nothing else: remove it and the lead is
      // emailed a second time. This is what makes the previous test meaningful.
      expect(await emailsSentTo(leadId)).toBe(2);
      expect(provider.calls).toHaveLength(2);
    } finally {
      // The duplicate rows this test deliberately created would make the index
      // rebuild fail, leaving every later test running without the guarantee.
      await AutomationRun.collection.deleteMany({});
      await AutomationRun.collection.createIndex({ ruleId: 1, eventId: 1 }, { unique: true });
    }
  });

  it('a rule killed midway leaves the completed actions done and does NOT re-run them', async () => {
    const leadId = await makeLead();
    // Three actions; the middle one is malformed so it cannot run, and the third
    // must still execute. This is the "dispatch damaged midway" shape.
    await makeRule([
      { type: 'add_tag', tag: 'audited' },
      { type: 'set_status', status: 'not-a-real-status' } as unknown as AutomationAction,
      EMAIL_ACTION,
    ]);
    const eventId = await append('lead.created', { leadId, source: 'website', sourceDetail: 'partial' });
    const service = createDefaultAutomationService();

    await dispatchPendingEvents(10, service);

    const run = await AutomationRun.findOne({ eventId: new Types.ObjectId(eventId!) }).lean().exec();
    expect(run?.outcome).toBe('failed');
    expect(run?.actionsRun).toHaveLength(3);
    expect(run?.actionsRun.map((entry) => entry.ok)).toEqual([true, false, true]);
    // The failure is discoverable on the run row, naming the action.
    expect(run?.actionsRun[1]?.error).toBeTruthy();
    expect(await emailsSentTo(leadId)).toBe(1);

    // DEFECT: a rule whose actions partially FAILED is never retried. The run
    // row is claimed up-front (automation.service.ts:416), the dispatcher
    // swallows per-rule errors (dispatcher.ts:109-111) and then calls
    // `markDone` (dispatcher.ts:114) regardless of outcome. A transient
    // failure — SMTP down, Mongo blip — permanently loses that action: a
    // redelivery collides with the claimed run row and skips.
    await EventOutbox.updateOne(
      { _id: new Types.ObjectId(eventId!) },
      { $set: { status: 'pending', nextAttemptAt: new Date(Date.now() - 1_000) } },
    ).exec();
    await dispatchPendingEvents(10, service);

    const runs = await AutomationRun.find({ eventId: new Types.ObjectId(eventId!) }).lean().exec();
    expect(runs).toHaveLength(1);
    expect(runs[0]?.outcome).toBe('failed'); // still failed, never retried
    expect(await emailsSentTo(leadId)).toBe(1); // the good action did not re-run either
  });

  it('DEFECT: a retryable provider failure is marked done and never retried', async () => {
    const leadId = await makeLead();
    await makeRule([EMAIL_ACTION]);
    provider.failWith = 'smtp temporarily unavailable';
    const eventId = await append('lead.created', { leadId, source: 'website', sourceDetail: 'transient' });
    const service = createDefaultAutomationService();

    const summary = await dispatchPendingEvents(10, service);
    expect(summary.dispatched).toBe(1);
    expect(summary.failed).toBe(0);

    const run = await AutomationRun.findOne({ eventId: new Types.ObjectId(eventId!) }).lean().exec();
    expect(run?.outcome).toBe('failed');
    expect(run?.error).toContain('actions failed');

    // DEFECT: the outbox row is `done`, not `pending`. The email was never sent
    // and never will be. `dispatchOne` only re-throws on an UNEXPECTED error; a
    // rule reporting `ok:false` is treated as a completed dispatch.
    const event = await EventOutbox.findById(eventId!).lean().exec();
    expect(event?.status).toBe('done');
    expect(await claimBatch(10)).toEqual([]);
    expect(await emailsSentTo(leadId)).toBe(0);
  });

  it('two workers dispatching the same backlog concurrently send each email once', async () => {
    const leadIds = await Promise.all(Array.from({ length: 6 }, () => makeLead()));
    await makeRule([EMAIL_ACTION]);
    for (const leadId of leadIds) {
      await append('lead.created', { leadId, source: 'website', sourceDetail: 'concurrent' });
    }

    const service = createDefaultAutomationService();
    const [left, right] = await Promise.all([dispatchPendingEvents(10, service), dispatchPendingEvents(10, service)]);

    expect(left.claimed + right.claimed).toBe(6);
    expect(provider.calls).toHaveLength(6);
    for (const leadId of leadIds) {
      expect(await emailsSentTo(leadId)).toBe(1);
    }
    expect(await EventOutbox.countDocuments({ status: 'done' })).toBe(6);
  });
});

/* ================================================================== *
 * 4. QUEUE
 * ================================================================== */

describe('audit 4 — mongo queue', () => {
  it('the job dedupeKey index is unique AND sparse in the database', async () => {
    const index = await indexByKey(QueueJob.collection, { dedupeKey: 1 });
    expect(index).toBeDefined();
    expect(index?.unique).toBe(true);
    expect(index?.sparse).toBe(true);
  });

  it('50 jobs with NO dedupeKey all exist — the sparse index skips ABSENT fields', async () => {
    const queue = makeQueue();
    const ids = await Promise.all(
      Array.from({ length: 50 }, (_, index) => queue.enqueue('dispatch_event', { eventId: `nodedupe-${index}` })),
    );

    expect(new Set(ids).size).toBe(50);
    expect(await QueueJob.countDocuments({})).toBe(50);

    // The load-bearing distinction, asserted directly against the stored
    // documents: the field is ABSENT. If `enqueue` wrote `dedupeKey: null`
    // instead, 49 of these would have collided with E11000.
    expect(await QueueJob.collection.countDocuments({ dedupeKey: { $exists: true } })).toBe(0);
    expect(await QueueJob.collection.countDocuments({ dedupeKey: null })).toBe(50);
  });

  it('a handler that NEVER resolves is abandoned at the drain timeout; stop() returns', async () => {
    const queue = makeQueue({ drainTimeoutMs: 300 });
    let entered = false;
    queue.process('dispatch_event', async () => {
      entered = true;
      await new Promise<void>(() => {
        /* never resolves — the hung-handler case */
      });
    });

    await queue.enqueue('dispatch_event', { eventId: 'hangs' });
    await queue.start();
    await waitFor(() => entered);

    const startedAt = Date.now();
    await queue.stop(); // must NOT hang forever
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeLessThan(5_000);

    // Abandoned, not lost: the row is still 'processing' holding a lease, and
    // the lease is what makes it recoverable.
    const job = await QueueJob.findOne({}).lean().exec();
    expect(job?.status).toBe('processing');
    expect(job?.lockedUntil).toBeInstanceOf(Date);
    expect(job!.lockedUntil!.getTime()).toBeGreaterThan(Date.now());

    // And the recovery path really does free it once the lease lapses.
    await QueueJob.updateOne({ _id: job?._id }, { $set: { lockedUntil: new Date(Date.now() - 1) } }).exec();
    const recovered = await queue.recoverStuck();
    expect(recovered.released + recovered.dead).toBe(1);
  });

  it('a handler that ALWAYS throws reaches `dead` and stays inspectable', async () => {
    const queue = makeQueue({ drainTimeoutMs: 2_000 });
    let attempts = 0;
    queue.process('dispatch_event', async () => {
      attempts += 1;
      throw new Error('poison job');
    });

    const id = await queue.enqueue('dispatch_event', { eventId: 'poison' }, { maxAttempts: 3 });

    // Step the queue by hand and zero the backoff between runs, rather than
    // waiting out a real 60s/5m/25m schedule.
    for (let pass = 0; pass < 3; pass += 1) {
      await queue.runOnce();
      await QueueJob.updateOne({ _id: new Types.ObjectId(id) }, { $set: { runAt: new Date(Date.now() - 1) } }).exec();
    }

    expect(attempts).toBe(3);
    const job = await QueueJob.findById(id).lean().exec();
    expect(job).not.toBeNull(); // NOT deleted
    expect(job?.status).toBe('dead');
    expect(job?.attempts).toBe(3);
    expect(job?.lastError).toContain('poison job');
    expect(job?.lockedUntil).toBeNull();

    // A dead job is inspectable through the public surface too.
    const stats = await queue.stats();
    expect(stats.dead).toBe(1);
    expect(stats).toHaveProperty('pending');
    expect(stats).toHaveProperty('completed');

    // …and it is not retried forever: a further pass claims nothing.
    expect(await queue.runOnce()).toBe(0);
    expect(attempts).toBe(3);
  });

  it('backoff is applied between retries rather than hot-looping', async () => {
    const queue = makeQueue({ drainTimeoutMs: 2_000 });
    queue.process('dispatch_event', async () => {
      throw new Error('fails once');
    });
    const id = await queue.enqueue('dispatch_event', { eventId: 'backoff' }, { maxAttempts: 5 });

    await queue.runOnce();
    const job = await QueueJob.findById(id).lean().exec();
    expect(job?.status).toBe('pending');
    expect(job!.runAt.getTime()).toBeGreaterThan(Date.now() + 1_000);
    expect(await queue.runOnce()).toBe(0); // not due yet
  });

  it('two queue instances racing the same jobs run each exactly once', async () => {
    const seen: string[] = [];
    const handler = async (job: { payload: Record<string, unknown> }): Promise<void> => {
      seen.push(String(job.payload.eventId));
      await sleep(5);
    };

    const left = makeQueue({ workerId: 'worker-left' });
    const right = makeQueue({ workerId: 'worker-right' });
    left.process('dispatch_event', handler);
    right.process('dispatch_event', handler);

    for (let index = 0; index < 20; index += 1) {
      await left.enqueue('dispatch_event', { eventId: `race-${index}` });
    }

    await Promise.all([left.runOnce(), right.runOnce()]);
    await waitFor(async () => (await QueueJob.countDocuments({ status: 'completed' })) === 20);

    expect(seen).toHaveLength(20);
    expect(new Set(seen).size).toBe(20);

    const holders = await QueueJob.distinct('lockedBy').exec();
    expect(holders).toEqual([null]);
  });
});

/* ================================================================== *
 * 5. LEASE EXPIRY
 * ================================================================== */

describe('audit 5 — lease expiry', () => {
  it('JOB_LEASE_MS is 120s and the claim stamps exactly that', async () => {
    const queue = makeQueue({ leaseMs: 120_000 });
    queue.process('dispatch_event', async () => sleep(5_000));
    await queue.enqueue('dispatch_event', { eventId: 'lease' });

    const before = Date.now();
    void queue.runOnce();
    await waitFor(async () => (await QueueJob.countDocuments({ status: 'processing' })) === 1);

    const job = await QueueJob.findOne({}).lean().exec();
    const lease = job!.lockedUntil!.getTime() - before;
    expect(lease).toBeGreaterThan(115_000);
    expect(lease).toBeLessThanOrEqual(121_000);
  });

  it('a `processing` job whose lease lapsed is RE-CLAIMABLE by the ordinary claim path', async () => {
    const queue = makeQueue();
    const runs: number[] = [];
    queue.process('dispatch_event', async () => {
      runs.push(Date.now());
    });

    const id = await queue.enqueue('dispatch_event', { eventId: 'orphan' });
    // Exactly what a SIGKILLed worker leaves: processing, one attempt consumed,
    // a lease nobody is holding any more.
    await QueueJob.updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { status: 'processing', lockedUntil: new Date(Date.now() - 60_000), lockedBy: 'dead-worker', attempts: 1 } },
    ).exec();

    // DEFECT (severity: low, but the comment is wrong): the ordinary claim path
    // filters on `status:'pending'` (mongo-queue.ts:352) so an EXPIRED
    // 'processing' lease is NOT re-claimed by a normal tick. The `$or` on
    // lockedUntil only ever matters for a pending row. The comment at
    // mongo-queue.ts:243-245 — "the claim query already ignores expired leases"
    // — is not what the query does.
    expect(await queue.runOnce()).toBe(0);
    expect(runs).toHaveLength(0);

    // `recoverStuck` IS required, and it does work.
    const recovered = await queue.recoverStuck();
    expect(recovered).toEqual({ released: 1, dead: 0 });
    expect(await queue.runOnce()).toBe(1);
    expect(runs).toHaveLength(1);

    const job = await QueueJob.findById(id).lean().exec();
    expect(job?.status).toBe('completed');
    // The crashed attempt stayed consumed, so a worker-killing job still dies.
    expect(job?.attempts).toBe(2);
  });

  it('an expired lease with no attempts left goes to `dead`, not around again', async () => {
    const queue = makeQueue();
    queue.process('dispatch_event', async () => undefined);
    const id = await queue.enqueue('dispatch_event', { eventId: 'exhausted' }, { maxAttempts: 2 });
    await QueueJob.updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { status: 'processing', lockedUntil: new Date(Date.now() - 1), lockedBy: 'gone', attempts: 2 } },
    ).exec();

    expect(await queue.recoverStuck()).toEqual({ released: 0, dead: 1 });
    const job = await QueueJob.findById(id).lean().exec();
    expect(job?.status).toBe('dead');
    expect(job?.lastError).toContain('lease expired');
  });

  it('DEFECT: a handler still running when its lease expires is executed TWICE', async () => {
    const queue = makeQueue({ leaseMs: 60, tickMs: 5, drainTimeoutMs: 3_000 });
    const entries: number[] = [];
    queue.process('dispatch_event', async () => {
      entries.push(Date.now());
      await sleep(600); // outlives the 60ms lease
    });

    await queue.enqueue('dispatch_event', { eventId: 'slow' }, { maxAttempts: 5 });
    // `start()`, not `runOnce()`: runOnce drains, which would wait the handler
    // out and hide the very overlap being tested.
    await queue.start();
    await waitFor(() => entries.length === 1);

    // The lease has lapsed while the first handler is still working. There is no
    // lease renewal — `lockedUntil` is written at claim time and cleared at
    // settle time, never extended — so recovery hands the SAME job to a second
    // execution while the first is still inside the handler.
    await sleep(150);
    const stillRunning = await QueueJob.findOne({}).lean().exec();
    expect(stillRunning?.status).toBe('processing');
    expect(stillRunning!.lockedUntil!.getTime()).toBeLessThan(Date.now());

    const recovered = await queue.recoverStuck();
    expect(recovered.released).toBe(1);
    await waitFor(() => entries.length >= 2, 5_000);

    // DEFECT: double execution. For `dispatch_event` and `sweep_sequences` the
    // downstream idempotency guards make this survivable, but the queue itself
    // provides at-least-once, not at-most-once, for any handler slower than its
    // lease. A handler with an unguarded side effect would duplicate it.
    expect(entries.length).toBeGreaterThanOrEqual(2);
    await queue.stop();
  });

  it('a sequence enrollment whose lease lapsed is re-claimable by the next sweep', async () => {
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    // A worker died holding it.
    await SequenceEnrollment.updateOne(
      { _id: new Types.ObjectId(enrollmentId) },
      { $set: { lockedUntil: new Date(Date.now() - 60_000), lockedBy: 'dead-worker' } },
    ).exec();

    const result = await processDueSteps(5, { workerId: 'live-worker', provider });
    // Unlike the queue, the sequence claim DOES accept a lapsed lease directly
    // (scheduler.ts:150), so no separate recovery pass is needed.
    expect(result.claimed).toBe(1);
    expect(result.sent).toBe(1);

    const enrollment = await SequenceEnrollment.findById(enrollmentId).lean().exec();
    expect(enrollment?.lockedUntil).toBeNull();
    expect(enrollment?.lockedBy).toBeNull();
  });

  it('a HELD (unexpired) enrollment lease blocks a second worker', async () => {
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0) });
    const enrollmentId = await enrollDue(sequenceId, leadId);
    await SequenceEnrollment.updateOne(
      { _id: new Types.ObjectId(enrollmentId) },
      { $set: { lockedUntil: new Date(Date.now() + 120_000), lockedBy: 'busy-worker' } },
    ).exec();

    const result = await processDueSteps(5, { workerId: 'other-worker', provider });
    expect(result.claimed).toBe(0);
    expect(provider.calls).toHaveLength(0);
  });

  it('STEP_LEASE_MS is 120s and two sweeps sharing a default workerId can release each other', async () => {
    const scheduler = readFileSync(resolve(SRC, 'modules/sequence/scheduler.ts'), 'utf8');
    expect(scheduler).toContain('export const STEP_LEASE_MS = 120_000');

    // DEFECT (latent): `DEFAULT_WORKER_ID` (scheduler.ts:93) is a single
    // module-level constant, and `releaseLock` (scheduler.ts:164-169) matches on
    // `lockedBy: workerId`. Two concurrent `processDueSteps()` calls in the SAME
    // process therefore share an identity, so one finishing its step clears the
    // other's lease mid-flight. Proven textually: there is exactly one
    // module-level default and release is keyed on it.
    expect(scheduler).toMatch(/const DEFAULT_WORKER_ID = `\$\{process\.pid\}-\$\{randomUUID\(\)\.slice\(0, 8\)\}`/);
    expect(scheduler).toContain('{ _id: enrollmentId, lockedBy: workerId }');
  });
});

/* ================================================================== *
 * 6. SEQUENCE EXACTLY-ONCE
 * ================================================================== */

describe('audit 6 — sequence exactly-once', () => {
  it('the unique {enrollmentId:1, stepIndex:1} index EXISTS in the database', async () => {
    const index = await indexByKey(SequenceSend.collection, { enrollmentId: 1, stepIndex: 1 });
    expect(index).toBeDefined();
    expect(index?.unique).toBe(true);
    expect(index?.sparse).toBeFalsy();
    expect(index?.name).toBe('enrollmentId_1_stepIndex_1');
  });

  it('the unique {sequenceId:1, leadId:1} enrollment index EXISTS in the database', async () => {
    const index = await indexByKey(SequenceEnrollment.collection, { sequenceId: 1, leadId: 1 });
    expect(index).toBeDefined();
    expect(index?.unique).toBe(true);
  });

  it('processDueSteps x3 in PARALLEL on one due enrollment sends exactly once', async () => {
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    const results = await Promise.all([
      processDueSteps(5, { workerId: 'sweep-a', provider }),
      processDueSteps(5, { workerId: 'sweep-b', provider }),
      processDueSteps(5, { workerId: 'sweep-c', provider }),
    ]);

    // Exactly one sweep claimed it.
    expect(results.reduce((sum, result) => sum + result.claimed, 0)).toBe(1);
    expect(results.reduce((sum, result) => sum + result.sent, 0)).toBe(1);

    const sends = await SequenceSend.find({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(sends).toHaveLength(1);
    expect(sends.filter((send) => send.status === 'sent')).toHaveLength(1);
    expect(sends[0]?.stepIndex).toBe(0);

    // One provider call, one email_sent row.
    expect(provider.calls).toHaveLength(1);
    expect(await LeadActivity.countDocuments({ leadId: new Types.ObjectId(leadId), action: 'email_sent' })).toBe(1);
  });

  it('10 parallel sweeps over 10 due enrollments send each step exactly once', async () => {
    const sequenceId = await makeSequence({ steps: steps(0) });
    const enrollmentIds: string[] = [];
    for (let index = 0; index < 10; index += 1) {
      enrollmentIds.push(await enrollDue(sequenceId, await makeLead()));
    }

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) => processDueSteps(10, { workerId: `sweep-${index}`, provider })),
    );

    expect(results.reduce((sum, result) => sum + result.sent, 0)).toBe(10);
    expect(provider.calls).toHaveLength(10);
    expect(await SequenceSend.countDocuments({ status: 'sent' })).toBe(10);
    for (const enrollmentId of enrollmentIds) {
      expect(await SequenceSend.countDocuments({ enrollmentId: new Types.ObjectId(enrollmentId) })).toBe(1);
    }
  });

  it('a ledger row stuck at `claimed` (crash between insert and provider) FAILS CLOSED', async () => {
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    // The exact residue of a worker killed after the ledger insert.
    await SequenceSend.create({
      enrollmentId: new Types.ObjectId(enrollmentId),
      leadId: new Types.ObjectId(leadId),
      sequenceId: new Types.ObjectId(sequenceId),
      stepIndex: 0,
      status: 'claimed',
      providerMessageId: null,
      denyReason: null,
      error: null,
      sentAt: null,
    });

    const result = await processDueSteps(5, { workerId: 'recovery', provider });
    expect(result.claimed).toBe(1);
    expect(result.sent).toBe(0);
    // Fails closed: an unknowable send is not repeated.
    expect(provider.calls).toHaveLength(0);
    expect(await SequenceSend.countDocuments({ enrollmentId: new Types.ObjectId(enrollmentId) })).toBe(1);

    // …and the enrollment still advances rather than wedging on that step.
    const enrollment = await SequenceEnrollment.findById(enrollmentId).lean().exec();
    expect(enrollment?.currentStep).toBe(1);
  });

  it('MUTATION PROOF: dropping the ledger index lets the same step send twice', async () => {
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    const index = await indexByKey(SequenceSend.collection, { enrollmentId: 1, stepIndex: 1 });
    await SequenceSend.collection.dropIndex(index!.name!);
    try {
      await processDueSteps(5, { workerId: 'm1', provider });
      // Rewind the enrollment as a crashed retry would leave it.
      await SequenceEnrollment.updateOne(
        { _id: new Types.ObjectId(enrollmentId) },
        { $set: { currentStep: 0, nextSendAt: new Date(Date.now() - 1_000), lockedUntil: null, lockedBy: null } },
      ).exec();
      await processDueSteps(5, { workerId: 'm2', provider });

      // Without the index the ledger does not collide and the stranger is
      // emailed twice. The index is the guarantee, as claimed.
      expect(provider.calls).toHaveLength(2);
      expect(await SequenceSend.countDocuments({ enrollmentId: new Types.ObjectId(enrollmentId) })).toBe(2);
    } finally {
      await SequenceSend.collection.deleteMany({});
      await SequenceSend.collection.createIndex({ enrollmentId: 1, stepIndex: 1 }, { unique: true });
    }
  });

  it('a second enrollment of the same lead in the same sequence is refused by the DB', async () => {
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0) });

    const results = await Promise.all([enroll(sequenceId, leadId), enroll(sequenceId, leadId)]);
    expect(await SequenceEnrollment.countDocuments({})).toBe(1);
    expect(results.filter((result) => result.ok).length).toBeGreaterThanOrEqual(1);
  });
});

/* ================================================================== *
 * 7. CONCURRENT UNSUBSCRIBE DURING SEND
 * ================================================================== */

describe('audit 7 — unsubscribe racing a send', () => {
  it('an unsubscribe landing AFTER the first gate is caught by the gate inside sendToLead', async () => {
    const leadId = await makeLead({
      emailStatus: 'active',
      consent: {
        marketing: true,
        basis: 'explicit_checkbox',
        capturedAt: new Date(),
        ip: '203.0.113.1',
        source: 'form',
      },
    });
    const sequenceId = await makeSequence({ purpose: 'marketing', steps: steps(0) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    // The injection point is the gate's one live database read. First call is
    // the scheduler's own gate: let it pass, THEN unsubscribe, so the race is
    // "the person clicked unsubscribe after we decided to send".
    let gateCalls = 0;
    const racingDeps = {
      async isSuppressed(email: string): Promise<boolean> {
        gateCalls += 1;
        const suppressed = await isSuppressed(email);
        if (gateCalls === 1) {
          // Happens between the scheduler's gate and the mailer's gate.
          await applyUnsubscribe(leadId, { source: 'audit-race' });
        }
        return suppressed;
      },
    };

    const result = await processDueSteps(5, {
      workerId: 'race-worker',
      provider,
      eligibilityDeps: racingDeps,
    });

    expect(gateCalls).toBeGreaterThanOrEqual(2); // both gates really ran
    expect(result.denied).toBe(1);
    expect(result.sent).toBe(0);

    // The provider was never reached.
    expect(provider.calls).toHaveLength(0);

    // The ledger row is settled, not left 'claimed', and says why.
    const send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(send?.status).toBe('skipped');
    expect(send?.denyReason).toBe('suppressed');

    // Terminal denial stops the enrollment rather than retrying it tomorrow.
    const enrollment = await SequenceEnrollment.findById(enrollmentId).lean().exec();
    expect(enrollment?.status).toBe('stopped');
  });

  it('DEFECT: an emailStatus-only unsubscribe mid-flight is NOT caught — the lead snapshot is stale', async () => {
    const leadId = await makeLead({ emailStatus: 'active' });
    const sequenceId = await makeSequence({ purpose: 'transactional', steps: steps(0) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    // The same race, but the unsubscribe only flips `emailStatus` and writes no
    // suppression row. That is reachable in production: applyUnsubscribe wraps
    // its `suppress()` call in try/catch and SWALLOWS a failure
    // (src/modules/mail/unsubscribe.ts:131-137), and an operator editing the
    // lead directly produces the same state.
    let gateCalls = 0;
    const racingDeps = {
      async isSuppressed(email: string): Promise<boolean> {
        gateCalls += 1;
        if (gateCalls === 1) {
          await Lead.updateOne({ _id: new Types.ObjectId(leadId) }, { $set: { emailStatus: 'unsubscribed' } }).exec();
        }
        return isSuppressed(email);
      },
    };

    const result = await processDueSteps(5, { workerId: 'stale', provider, eligibilityDeps: racingDeps });

    // DEFECT: the email goes out to an unsubscribed lead. `processClaimed` loads
    // the lead once (scheduler.ts:381) and passes that SNAPSHOT to both gates
    // (scheduler.ts:396 and, via `sendToLead`, scheduler.ts:413). Neither gate
    // re-reads `emailStatus`; only the suppression lookup is live. The window is
    // the ledger insert plus the gate, which is small but real.
    expect(result.sent).toBe(1);
    expect(provider.calls).toHaveLength(1);

    const lead = await Lead.findById(leadId).lean().exec();
    expect(lead?.emailStatus).toBe('unsubscribed'); // …and they had unsubscribed

    const send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(send?.status).toBe('sent');
  });

  it('an unsubscribe BEFORE the sweep is caught and stops the enrollment', async () => {
    const leadId = await makeLead({
      consent: {
        marketing: true,
        basis: 'explicit_checkbox',
        capturedAt: new Date(),
        ip: '203.0.113.2',
        source: 'form',
      },
    });
    const sequenceId = await makeSequence({ purpose: 'marketing', steps: steps(0, 24) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    await applyUnsubscribe(leadId, { source: 'audit-before' });

    const result = await processDueSteps(5, { workerId: 'before', provider });
    expect(result.sent).toBe(0);
    expect(provider.calls).toHaveLength(0);

    const enrollment = await SequenceEnrollment.findById(enrollmentId).lean().exec();
    expect(enrollment?.status).toBe('stopped');
    expect(enrollment?.stoppedReason).toBeTruthy();

    const send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(send?.status).toBe('skipped');
    expect(send?.denyReason).toBe('unsubscribed');
  });

  it('a suppression added by a DIFFERENT lead for the same inbox still blocks the send', async () => {
    const leadId = await makeLead({ email: 'shared@inbox.test' });
    const sequenceId = await makeSequence({ purpose: 'transactional', steps: steps(0) });
    await enrollDue(sequenceId, leadId);

    await suppress('shared@inbox.test', 'unsubscribe', 'other-lead');

    const result = await processDueSteps(5, { workerId: 'cross', provider });
    expect(result.sent).toBe(0);
    expect(provider.calls).toHaveLength(0);
  });
});

/* ================================================================== *
 * 8. RETRY EXHAUSTION
 * ================================================================== */

describe('audit 8 — sequence retry exhaustion', () => {
  it('a permanently failing provider stops the enrollment and records a discoverable reason', async () => {
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const enrollmentId = await enrollDue(sequenceId, leadId);
    provider.failWith = 'smtp 554 permanent';

    // Drive the attempts by hand, clearing the backoff each pass rather than
    // waiting out a real 60s → 5m → 25m schedule.
    for (let pass = 0; pass < MAX_STEP_ATTEMPTS; pass += 1) {
      await processDueSteps(5, { workerId: `fail-${pass}`, provider });
      const current = await SequenceEnrollment.findById(enrollmentId).lean().exec();
      // Once it has given up, leave it alone — re-arming nextSendAt here would
      // be the test fabricating the state it is supposed to observe.
      if (current?.status !== 'active') break;
      await SequenceEnrollment.updateOne(
        { _id: new Types.ObjectId(enrollmentId) },
        { $set: { nextSendAt: new Date(Date.now() - 1_000), lockedUntil: null, lockedBy: null } },
      ).exec();
    }

    const enrollment = await SequenceEnrollment.findById(enrollmentId).lean().exec();
    expect(enrollment?.status).toBe('stopped');
    expect(enrollment?.attempts).toBe(MAX_STEP_ATTEMPTS);
    expect(enrollment?.nextSendAt).toBeNull();

    // DEFECT (contract gap, acknowledged in-source at scheduler.ts:480-482):
    // UNENROLL_REASONS has no `send_failed`, so an operator filtering stopped
    // enrollments sees `manual` for a machine failure nobody performed.
    expect(enrollment?.stoppedReason).toBe('manual');

    // The real cause IS discoverable, in two places.
    const send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(send?.status).toBe('failed');
    expect(send?.error).toContain('smtp 554 permanent');

    const unenrolled = await LeadActivity.findOne({
      leadId: new Types.ObjectId(leadId),
      action: 'sequence_unenrolled',
    })
      .lean()
      .exec();
    expect(unenrolled).not.toBeNull();
    const metadata = (unenrolled?.metadata ?? {}) as Record<string, unknown>;
    expect(metadata.cause).toBe('send_failures_exhausted');
    expect(metadata.attempts).toBe(MAX_STEP_ATTEMPTS);
    expect(String(metadata.lastError)).toContain('smtp 554 permanent');

    // Stopped means stopped: no further sweep touches it.
    provider.failWith = null;
    const after = await processDueSteps(5, { workerId: 'after', provider });
    expect(after.claimed).toBe(0);
  });

  it('a transient failure retries on the SAME ledger row rather than colliding with it', async () => {
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    provider.failWith = 'temporary';
    await processDueSteps(5, { workerId: 'try-1', provider });
    let send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(send?.status).toBe('failed');

    provider.failWith = null;
    await SequenceEnrollment.updateOne(
      { _id: new Types.ObjectId(enrollmentId) },
      { $set: { nextSendAt: new Date(Date.now() - 1_000), lockedUntil: null, lockedBy: null } },
    ).exec();
    const result = await processDueSteps(5, { workerId: 'try-2', provider });

    expect(result.sent).toBe(1);
    expect(await SequenceSend.countDocuments({ enrollmentId: new Types.ObjectId(enrollmentId) })).toBe(1);
    send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    expect(send?.status).toBe('sent');
    expect(send?.error).toBeNull();

    // The retry budget resets for the next step.
    const enrollment = await SequenceEnrollment.findById(enrollmentId).lean().exec();
    expect(enrollment?.attempts).toBe(0);
    expect(enrollment?.currentStep).toBe(1);
  });
});

/* ================================================================== *
 * 9. WORKER RESTART
 * ================================================================== */

describe('audit 9 — worker restart', () => {
  it('work enqueued before a stop survives it and completes under a NEW queue instance', async () => {
    const first = makeQueue({ tickMs: 5, drainTimeoutMs: 500 });
    const handled: string[] = [];

    // The first worker takes nothing: it is started and stopped with no handler
    // for this name, which is the "deployed, then restarted" shape.
    first.process('sweep_sequences', async () => undefined);
    for (let index = 0; index < 8; index += 1) {
      await first.enqueue('dispatch_event', { eventId: `restart-${index}` });
    }
    await first.start();
    await sleep(40);
    await first.stop();

    expect(await QueueJob.countDocuments({ status: 'pending' })).toBe(8);

    const second = makeQueue({ tickMs: 5, workerId: 'restarted-worker', drainTimeoutMs: 2_000 });
    second.process('dispatch_event', async (job) => {
      handled.push(String(job.payload.eventId));
    });
    await second.start();
    await waitFor(async () => (await QueueJob.countDocuments({ status: 'completed' })) === 8);
    await second.stop();

    expect(new Set(handled).size).toBe(8);
    expect(await QueueJob.countDocuments({ status: 'pending' })).toBe(0);
  });

  it('a job orphaned by a hard crash is recovered on the next boot, exactly once', async () => {
    const crashed = makeQueue({ leaseMs: 200, drainTimeoutMs: 200 });
    let entered = 0;
    crashed.process('dispatch_event', async () => {
      entered += 1;
      await new Promise<void>(() => {
        /* the process dies here */
      });
    });
    const id = await crashed.enqueue('dispatch_event', { eventId: 'crash' });
    await crashed.start();
    await waitFor(() => entered === 1);
    await crashed.stop(); // drain times out and abandons it — i.e. the crash

    expect((await QueueJob.findById(id).lean().exec())?.status).toBe('processing');
    await sleep(250); // the lease lapses

    // The reboot path, in the order src/worker.ts runs it.
    const rebooted = makeQueue({ tickMs: 5, workerId: 'rebooted', drainTimeoutMs: 2_000 });
    const completions: string[] = [];
    rebooted.process('dispatch_event', async (job) => {
      completions.push(String(job.payload.eventId));
    });
    const recovered = await rebooted.recoverStuck();
    expect(recovered.released).toBe(1);
    await rebooted.start();
    await waitFor(async () => (await QueueJob.countDocuments({ status: 'completed' })) === 1);
    await rebooted.stop();

    expect(completions).toEqual(['crash']);
    const job = await QueueJob.findById(id).lean().exec();
    expect(job?.status).toBe('completed');
    expect(job?.lockedUntil).toBeNull();
    expect(job?.attempts).toBe(2); // the crashed attempt stayed consumed
  });

  it('a pending enrollment survives a restart because the sweep is stateless', async () => {
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    // "Process died before the sweep ran" is indistinguishable from "it has not
    // run yet": the enrollment row is the only state.
    const result = await processDueSteps(5, { workerId: 'after-restart', provider });
    expect(result.sent).toBe(1);
    expect(await SequenceSend.countDocuments({ enrollmentId: new Types.ObjectId(enrollmentId) })).toBe(1);
  });
});

/* ================================================================== *
 * 10. MONGODB TRANSACTIONS
 * ================================================================== */

describe('audit 10 — transactions', () => {
  const FILES = [
    'server.ts',
    'worker.ts',
    'app.ts',
    'infra/db/connection.ts',
    'modules/event/event.store.ts',
    'modules/queue/mongo-queue.ts',
    'modules/sequence/scheduler.ts',
    'modules/sequence/enrollment.service.ts',
    'modules/automation/dispatcher.ts',
    'modules/automation/automation.service.ts',
    'modules/automation/actions.ts',
    'modules/capture/capture.service.ts',
    'modules/lead/lead.service.ts',
    'modules/lead/lead.repository.ts',
    'modules/mail/mailer.ts',
    'modules/mail/unsubscribe.ts',
    'modules/suppression/suppression.service.ts',
    'modules/activity/activity.service.ts',
    'modules/integration/sync.service.ts',
    'wiring/lead-side-effects.ts',
  ];

  it('NO code path opens a session or a transaction — safe on standalone Mongo', () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      const source = readFileSync(resolve(SRC, file), 'utf8');
      // `.session(` is excluded deliberately: it is the other half of the same
      // API and equally unusable on a standalone deployment.
      if (/startSession|withTransaction|startTransaction|\.session\(/.test(source)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it('every atomicity claim rests on a single-document operation, not a transaction', () => {
    const eventStoreSource = readFileSync(resolve(SRC, 'modules/event/event.store.ts'), 'utf8');
    const queueSource = readFileSync(resolve(SRC, 'modules/queue/mongo-queue.ts'), 'utf8');
    const schedulerSource = readFileSync(resolve(SRC, 'modules/sequence/scheduler.ts'), 'utf8');
    const captureSource = readFileSync(resolve(SRC, 'modules/capture/capture.service.ts'), 'utf8');

    // Each claim path is one findOneAndUpdate; single-document writes are atomic
    // on a standalone server, so none of this needs a replica set.
    expect(eventStoreSource).toContain('EventOutbox.findOneAndUpdate');
    expect(queueSource).toContain('QueueJob.findOneAndUpdate');
    expect(schedulerSource).toContain('SequenceEnrollment.findOneAndUpdate');
    expect(captureSource).toContain('$setOnInsert');
  });
});

/* ================================================================== *
 * 11. GRACEFUL SHUTDOWN
 * ================================================================== */

describe('audit 11 — graceful shutdown', () => {
  const serverSource = readFileSync(resolve(SRC, 'server.ts'), 'utf8');
  const workerSource = readFileSync(resolve(SRC, 'worker.ts'), 'utf8');
  const runtimeSource = readFileSync(resolve(SRC, 'engine-runtime.ts'), 'utf8');

  it('src/server.ts drains the HTTP server, closes the DB, and has a forced-exit timeout', () => {
    expect(serverSource).toMatch(/for \(const signal of \['SIGINT', 'SIGTERM'\]/);
    expect(serverSource).toContain('server.close(');
    expect(serverSource).toContain('disconnectDatabase()');
    expect(serverSource).toMatch(/setTimeout\([\s\S]*?process\.exit\(1\)[\s\S]*?\}, 15_000\)/);
    // Re-entrancy: a second SIGTERM must not start a second shutdown.
    expect(serverSource).toContain('if (closing) return;');
  });

  it('src/worker.ts stops the engine, closes the DB, and forces exit after 15s', () => {
    expect(workerSource).toMatch(/engine\s*\n?\s*\.stop\(\)/);
    expect(workerSource).toContain('disconnectDatabase()');
    expect(workerSource).toMatch(/setTimeout\([\s\S]*?process\.exit\(1\)[\s\S]*?\}, 15_000\)/);
    expect(workerSource).toContain('if (closing) return;');
    // The sweep lives in the runtime both entry points share.
    expect(runtimeSource).toContain('queue.recoverStuck()');
  });

  it('the API process runs the engine in-process, and says so when it does not', () => {
    // The host supervises the web process and nothing else, so the engine runs
    // inside it by default. Without it the API still accepts leads and writes
    // events that nothing ever dispatches — while looking perfectly healthy.
    expect(serverSource).toContain('RUN_WORKER_IN_PROCESS');
    expect(serverSource).toContain("startEngine({ mode: 'in-process' })");
    // Opting out is loud, not silent.
    expect(serverSource).toMatch(/logger\.warn\(/);
    // Starting it from server.ts, not app.ts: every test calling createApp()
    // would otherwise boot a worker.
    const appSource = readFileSync(resolve(SRC, 'app.ts'), 'utf8');
    expect(appSource).not.toContain('startEngine');
  });

  it('DEFECT: both forced-exit timers are unref()d, so the guarantee is conditional', () => {
    // DEFECT: `force.unref()` stops the timer from
    // holding the event loop open. If the drain stalls on something that is
    // ALSO not holding the loop open, the process exits on its own with code 0
    // before the forced exit(1) ever fires, and an orchestrator reads a stalled
    // shutdown as a clean one. The timer only fires while something else keeps
    // the loop alive.
    expect(serverSource).toContain('force.unref();');
    expect(workerSource).toContain('force.unref();');
  });

  it('DEFECT: server.ts never destroys keep-alive sockets, so close() can wait out the budget', () => {
    // DEFECT: `server.close()` waits for every idle keep-alive connection to go
    // away by itself. Node exposes `closeIdleConnections()` / `closeAllConnections()`
    // for exactly this and neither is called, so a client holding a keep-alive
    // socket delays shutdown until the 10s force. Not data loss, but it turns
    // every deploy into a 10s stall and an exit code of 1.
    expect(serverSource).not.toContain('closeIdleConnections');
    expect(serverSource).not.toContain('closeAllConnections');
  });

  it('queue.stop() really does drain a healthy in-flight handler to completion', async () => {
    const queue = makeQueue({ tickMs: 5, drainTimeoutMs: 5_000 });
    let finished = false;
    queue.process('dispatch_event', async () => {
      await sleep(150);
      finished = true;
    });

    await queue.enqueue('dispatch_event', { eventId: 'drain-me' });
    await queue.start();
    await waitFor(async () => (await QueueJob.countDocuments({ status: 'processing' })) === 1);

    await queue.stop();
    // Drained, not abandoned: the handler ran to the end and the row settled.
    expect(finished).toBe(true);
    const job = await QueueJob.findOne({}).lean().exec();
    expect(job?.status).toBe('completed');
    expect(job?.lockedUntil).toBeNull();
  });

  it('stop() is idempotent and a stopped queue claims nothing further', async () => {
    const queue = makeQueue();
    let runs = 0;
    queue.process('dispatch_event', async () => {
      runs += 1;
    });
    await queue.start();
    await queue.stop();
    await queue.stop();

    await queue.enqueue('dispatch_event', { eventId: 'after-stop' });
    await sleep(60);
    expect(runs).toBe(0);
    expect(await QueueJob.countDocuments({ status: 'pending' })).toBe(1);
  });

  it('FIXED: shutdown awaits the in-flight engine tick before tearing down', async () => {
    // The tick is tracked rather than fired and forgotten, and shutdown waits
    // for it. Abandoning a tick mid-sweep is not merely a lost cycle — see the
    // consequence proven below.
    expect(runtimeSource).toContain('clearInterval(timer)');
    expect(runtimeSource).toMatch(/inFlight/);
    // The in-flight tick is awaited BEFORE the queue stops: a tick abandoned
    // between claiming a ledger row and calling the provider leaves a step that
    // can never be sent.
    const stopBody = runtimeSource.slice(runtimeSource.indexOf('async stop()'));
    expect(stopBody.indexOf('await inFlight')).toBeLessThan(stopBody.indexOf('queue.stop()'));

    // WHY it matters: a sweep killed between
    // the ledger insert and the provider's answer leaves a `claimed` row, and
    // the scheduler then FAILS CLOSED on it — so the step is advanced past,
    // never sent, and never retried. Proven here against the real scheduler.
    const leadId = await makeLead();
    const sequenceId = await makeSequence({ steps: steps(0, 24) });
    const enrollmentId = await enrollDue(sequenceId, leadId);

    await SequenceSend.create({
      enrollmentId: new Types.ObjectId(enrollmentId),
      leadId: new Types.ObjectId(leadId),
      sequenceId: new Types.ObjectId(sequenceId),
      stepIndex: 0,
      status: 'claimed',
      providerMessageId: null,
      denyReason: null,
      error: null,
      sentAt: null,
    });

    await processDueSteps(5, { workerId: 'post-shutdown', provider });

    // Step 0 is silently skipped: no email, and the enrollment has moved on.
    expect(provider.calls).toHaveLength(0);
    const enrollment = await SequenceEnrollment.findById(enrollmentId).lean().exec();
    expect(enrollment?.currentStep).toBe(1);
    const send = await SequenceSend.findOne({ enrollmentId: new Types.ObjectId(enrollmentId) }).lean().exec();
    // Still 'claimed' — nothing settles it, so there is no `failed` row to find.
    expect(send?.status).toBe('claimed');
  });

  it('the worker DOES drive the outbox and the sequence sweep, not just the queue', () => {
    // Nothing in src/ enqueues a `dispatch_event` or `sweep_sequences` job, so
    // the registered handlers alone would never fire. The engine tick is what
    // actually moves the outbox and due enrollments.
    expect(runtimeSource).toContain('dispatchPendingEvents()');
    expect(runtimeSource).toContain('processDueSteps()');
    expect(runtimeSource).toMatch(/setInterval\(/);
    // Both halves are failure-isolated: one throwing must not stop the other.
    expect(runtimeSource).toContain('event dispatch failed');
    expect(runtimeSource).toContain('sequence sweep failed');
  });

  it('ADDRESSED: the engine runs inside the supervised API process by default', () => {
    // The original defect was real: a standalone worker that exits stays exited,
    // and every automation dispatch and sequence send silently stops. There is
    // still no pm2 config, systemd unit or Procfile in this repo — so the fix is
    // not to supervise a second process but to avoid needing one. The engine now
    // runs inside the API process, which the host already keeps alive.
    const pkg = JSON.parse(readFileSync(resolve(SRC, '../package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts['start:worker']).toBe('node dist/worker.js');
    expect(Object.keys(pkg.scripts).some((name) => /pm2|supervis|forever|systemd/i.test(name))).toBe(false);

    // The standalone worker remains for hosts that can supervise it.
    expect(workerSource).toContain('RUN_WORKER_IN_PROCESS=false');
    expect(serverSource).toContain("startEngine({ mode: 'in-process' })");
  });
});
