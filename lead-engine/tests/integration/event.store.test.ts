import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_EVENT_DEPTH } from '../../src/contracts';
import { LeadActivity } from '../../src/modules/activity/activity.model';
import { record } from '../../src/modules/activity/activity.service';
import { EventOutbox, ensureEventIndexes } from '../../src/modules/event/event.model';
import {
  append,
  claimBatch,
  findById,
  markDone,
  markFailed,
  pendingCount,
} from '../../src/modules/event/event.store';

let memory: MongoMemoryServer;

const LEAD_ID = new Types.ObjectId();

beforeAll(async () => {
  memory = await MongoMemoryServer.create();
  await mongoose.connect(memory.getUri(), { dbName: 'lead_engine_test' });
  // The dedupe guarantee is the unique index; wait for it before relying on it.
  await ensureEventIndexes();
  await LeadActivity.init();
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await memory.stop();
});

beforeEach(async () => {
  // Native driver: the activity schema refuses every deleteMany by design.
  await EventOutbox.collection.deleteMany({});
  await LeadActivity.collection.deleteMany({});
});

describe('event outbox — append', () => {
  it('appends an event and reads it back', async () => {
    const id = await append('lead.created', { leadId: LEAD_ID.toString(), source: 'website', sourceDetail: '' }, {
      correlationId: 'req-1',
    });

    expect(id).toBeTruthy();
    const stored = await findById(id as string);
    expect(stored).not.toBeNull();
    expect(stored?.name).toBe('lead.created');
    expect(stored?.payload).toEqual({ leadId: LEAD_ID.toString(), source: 'website', sourceDetail: '' });
    expect(stored?.status).toBe('pending');
    expect(stored?.depth).toBe(0);
    expect(stored?.attempts).toBe(0);
    expect(stored?.correlationId).toBe('req-1');
    expect(stored?.processedAt).toBeNull();
    expect(stored?.occurredAt).toBeInstanceOf(Date);
  });

  it('appends only once for a repeated dedupeKey, and both calls succeed', async () => {
    const payload = { leadId: LEAD_ID.toString(), source: 'toolkit', sourceDetail: '' };

    const first = await append('lead.created', payload, { dedupeKey: 'capture:abc123' });
    const second = await append('lead.created', payload, { dedupeKey: 'capture:abc123' });

    expect(first).toBeTruthy();
    expect(second).toBe(first);
    await expect(EventOutbox.countDocuments({ dedupeKey: 'capture:abc123' })).resolves.toBe(1);
  });

  it('does not collide rows that have no dedupeKey', async () => {
    await append('lead.updated', { leadId: LEAD_ID.toString(), changed: ['status'] });
    await append('lead.updated', { leadId: LEAD_ID.toString(), changed: ['owner'] });
    await expect(EventOutbox.countDocuments({})).resolves.toBe(2);
  });

  it('refuses a chain deeper than MAX_EVENT_DEPTH instead of throwing', async () => {
    const accepted = await append('lead.tagged', { leadId: LEAD_ID.toString(), tag: 'hot' }, {
      depth: MAX_EVENT_DEPTH,
    });
    expect(accepted).toBeTruthy();

    const refused = await append('lead.tagged', { leadId: LEAD_ID.toString(), tag: 'hot' }, {
      depth: MAX_EVENT_DEPTH + 1,
    });

    expect(refused).toBeNull();
    await expect(EventOutbox.countDocuments({})).resolves.toBe(1);
  });
});

describe('event outbox — claiming', () => {
  async function seedPending(count: number): Promise<void> {
    await Promise.all(
      Array.from({ length: count }, (_unused, index) =>
        append('lead.updated', { leadId: LEAD_ID.toString(), changed: [`field-${index}`] }),
      ),
    );
  }

  it('claims due events and flips them to processing', async () => {
    await seedPending(3);
    const claimed = await claimBatch(10);

    expect(claimed).toHaveLength(3);
    await expect(EventOutbox.countDocuments({ status: 'processing' })).resolves.toBe(3);
    await expect(pendingCount()).resolves.toBe(0);
  });

  it('leaves events whose nextAttemptAt is in the future alone', async () => {
    const id = await append('email.failed', { leadId: LEAD_ID.toString(), reason: 'greylisted' });
    await EventOutbox.updateOne(
      { _id: new Types.ObjectId(id as string) },
      { $set: { nextAttemptAt: new Date(Date.now() + 60_000) } },
    );

    await expect(claimBatch(10)).resolves.toHaveLength(0);
    await expect(pendingCount()).resolves.toBe(1);
  });

  it('respects the batch limit', async () => {
    await seedPending(5);
    await expect(claimBatch(2)).resolves.toHaveLength(2);
    await expect(pendingCount()).resolves.toBe(3);
  });

  // The multi-worker safety proof: two concurrent claimers, no row taken twice.
  it('never claims the same event twice when two workers claim in parallel', async () => {
    const total = 24;
    await seedPending(total);

    const [workerA, workerB] = await Promise.all([claimBatch(total), claimBatch(total)]);

    const ids = [...workerA, ...workerB].map((event) => event.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(total);
    await expect(pendingCount()).resolves.toBe(0);
    await expect(EventOutbox.countDocuments({ status: 'processing' })).resolves.toBe(total);
  });
});

describe('event outbox — completion and retry', () => {
  it('markDone sets processedAt and the done status', async () => {
    const id = await append('email.sent', { leadId: LEAD_ID.toString(), messageId: 'm-1', subject: 'Hi' });
    await claimBatch(1);
    await markDone(id as string);

    const stored = await findById(id as string);
    expect(stored?.status).toBe('done');
    expect(stored?.processedAt).toBeInstanceOf(Date);
    await expect(pendingCount()).resolves.toBe(0);
  });

  it('markFailed records attempts, the error and the retry time, and re-queues', async () => {
    const id = await append('email.sent', { leadId: LEAD_ID.toString(), messageId: null, subject: 'Hi' });
    await claimBatch(1);

    const retryAt = new Date(Date.now() + 60_000);
    await markFailed(id as string, new Error('smtp timeout'), retryAt);

    const stored = await findById(id as string);
    expect(stored?.attempts).toBe(1);
    expect(stored?.lastError).toBe('smtp timeout');
    expect(stored?.nextAttemptAt.getTime()).toBe(retryAt.getTime());
    // Re-queued rather than abandoned, but not due yet.
    expect(stored?.status).toBe('pending');
    await expect(claimBatch(10)).resolves.toHaveLength(0);
  });

  it('markFailed without a retry time gives up and keeps the row for inspection', async () => {
    const id = await append('email.failed', { leadId: LEAD_ID.toString(), reason: 'hard bounce' });
    await claimBatch(1);
    await markFailed(id as string, 'unroutable address');

    const stored = await findById(id as string);
    expect(stored?.status).toBe('failed');
    expect(stored?.attempts).toBe(1);
    expect(stored?.lastError).toBe('unroutable address');
  });
});

describe('lead activity — immutability', () => {
  it('refuses updateOne on an activity row', async () => {
    await record({ leadId: LEAD_ID, action: 'note_added', actorType: 'user', actorName: 'Ada' });
    const stored = await LeadActivity.findOne({ leadId: LEAD_ID }).exec();
    expect(stored).not.toBeNull();

    await expect(
      LeadActivity.updateOne({ _id: stored?._id }, { $set: { action: 'lead_created' } }).exec(),
    ).rejects.toThrow(/append-only/i);

    const unchanged = await LeadActivity.findById(stored?._id).exec();
    expect(unchanged?.action).toBe('note_added');
  });

  it('refuses findOneAndUpdate, updateMany, deleteOne and deleteMany', async () => {
    await record({ leadId: LEAD_ID, action: 'tag_added', actorType: 'user', actorName: 'Ada' });

    await expect(LeadActivity.findOneAndUpdate({}, { $set: { actorName: 'Nobody' } }).exec()).rejects.toThrow(
      /append-only/i,
    );
    await expect(LeadActivity.updateMany({}, { $set: { actorName: 'Nobody' } }).exec()).rejects.toThrow(
      /append-only/i,
    );
    await expect(LeadActivity.deleteOne({ leadId: LEAD_ID }).exec()).rejects.toThrow(/append-only/i);
    await expect(LeadActivity.deleteMany({}).exec()).rejects.toThrow(/append-only/i);

    await expect(LeadActivity.countDocuments({})).resolves.toBe(1);
  });

  it('stores metadata and the denormalised actor name, newest first in the timeline', async () => {
    await record({ leadId: LEAD_ID, action: 'lead_created', actorType: 'api', actorName: 'Toolkit key' });
    await record({
      leadId: LEAD_ID,
      action: 'status_changed',
      actorType: 'user',
      actorId: 'user-7',
      actorName: 'Ada Lovelace',
      metadata: { from: 'new', to: 'contacted' },
      correlationId: 'req-9',
    });

    const { timeline, purgeForLead } = await import('../../src/modules/activity/activity.service');
    const page = await timeline(LEAD_ID, { page: 1, pageSize: 10 });

    expect(page.total).toBe(2);
    expect(page.items[0]?.action).toBe('status_changed');
    expect(page.items[0]?.actorName).toBe('Ada Lovelace');
    expect(page.items[0]?.metadata).toEqual({ from: 'new', to: 'contacted' });
    expect(page.items[1]?.metadata).toEqual({});

    // The one sanctioned delete path still works.
    await expect(purgeForLead(LEAD_ID)).resolves.toBe(2);
    await expect(LeadActivity.countDocuments({ leadId: LEAD_ID })).resolves.toBe(0);
  });
});
