import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The model is mocked so this stays a unit test: no Mongo, no index building,
// and the failure path can be forced rather than waited for.
vi.mock('../../src/modules/activity/activity.model', () => ({
  LeadActivity: {
    create: vi.fn(),
    insertMany: vi.fn(),
  },
  purgeActivityForLead: vi.fn(),
}));

import { logger } from '../../src/infra/logger';
import { LeadActivity } from '../../src/modules/activity/activity.model';
import { record, recordMany } from '../../src/modules/activity/activity.service';

const create = vi.mocked(LeadActivity.create);
const insertMany = vi.mocked(LeadActivity.insertMany);

const LEAD_ID = new Types.ObjectId().toString();

/** The first argument `record` handed to the model. */
function writtenDoc(): Record<string, unknown> {
  const call = create.mock.calls[0];
  expect(call).toBeDefined();
  return (call as unknown[])[0] as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  create.mockResolvedValue({ _id: new Types.ObjectId() } as never);
  insertMany.mockResolvedValue([{}, {}] as never);
});

describe('activity service — failure isolation', () => {
  it('does not throw when the repository write fails', async () => {
    create.mockRejectedValueOnce(new Error('mongo is down'));

    await expect(
      record({ leadId: LEAD_ID, action: 'status_changed', actorType: 'user', actorName: 'Ada' }),
    ).resolves.toBeNull();
  });

  it('logs the lost audit entry at error level with full context', async () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined as never);
    create.mockRejectedValueOnce(new Error('mongo is down'));

    await record({
      leadId: LEAD_ID,
      action: 'note_added',
      actorType: 'user',
      actorId: 'user-7',
      actorName: 'Ada',
      correlationId: 'req-123',
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const context = errorSpy.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(context.action).toBe('note_added');
    expect(context.leadId).toBe(LEAD_ID);
    expect(context.actorId).toBe('user-7');
    expect(context.correlationId).toBe('req-123');
    expect(context.err).toBeInstanceOf(Error);

    errorSpy.mockRestore();
  });

  it('keeps a batch failure out of the caller path too', async () => {
    insertMany.mockRejectedValueOnce(new Error('mongo is down'));

    await expect(
      recordMany([{ leadId: LEAD_ID, action: 'imported' }, { leadId: LEAD_ID, action: 'tag_added' }]),
    ).resolves.toBe(0);
  });

  it('reports how many rows a successful batch wrote', async () => {
    await expect(
      recordMany([{ leadId: LEAD_ID, action: 'imported' }, { leadId: LEAD_ID, action: 'tag_added' }]),
    ).resolves.toBe(2);
    expect(insertMany).toHaveBeenCalledTimes(1);
  });

  it('writes nothing for an empty batch', async () => {
    await expect(recordMany([])).resolves.toBe(0);
    expect(insertMany).not.toHaveBeenCalled();
  });
});

describe('activity service — normalisation', () => {
  it('defaults metadata to an empty object rather than undefined', async () => {
    await record({ leadId: LEAD_ID, action: 'lead_created' });
    expect(writtenDoc().metadata).toEqual({});
  });

  it('keeps metadata that was supplied', async () => {
    await record({ leadId: LEAD_ID, action: 'status_changed', metadata: { from: 'new', to: 'contacted' } });
    expect(writtenDoc().metadata).toEqual({ from: 'new', to: 'contacted' });
  });

  it('defaults actorType to system and actorId to null', async () => {
    await record({ leadId: LEAD_ID, action: 'lead_created' });
    const doc = writtenDoc();
    expect(doc.actorType).toBe('system');
    expect(doc.actorId).toBeNull();
    expect(doc.correlationId).toBeNull();
  });

  it('denormalises the actor name it was given', async () => {
    await record({
      leadId: LEAD_ID,
      action: 'owner_assigned',
      actorType: 'user',
      actorId: 'user-7',
      actorName: 'Ada Lovelace',
    });
    // Stored verbatim: deleting user-7 later must not erase who did this.
    expect(writtenDoc().actorName).toBe('Ada Lovelace');
  });

  it('falls back to a label for the actor type when no name is given', async () => {
    await record({ leadId: LEAD_ID, action: 'automation_action', actorType: 'automation' });
    expect(writtenDoc().actorName).toBe('Automation');
  });

  it('treats a blank actor name as missing', async () => {
    await record({ leadId: LEAD_ID, action: 'email_sent', actorType: 'sequence', actorName: '   ' });
    expect(writtenDoc().actorName).toBe('Sequence');
  });

  it('casts a string leadId to an ObjectId', async () => {
    await record({ leadId: LEAD_ID, action: 'lead_created' });
    const leadId = writtenDoc().leadId;
    expect(leadId).toBeInstanceOf(Types.ObjectId);
    expect(String(leadId)).toBe(LEAD_ID);
  });
});
