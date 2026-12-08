import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, NotFoundError, ValidationError } from '../../src/core/errors';
import {
  normalizeEmail,
  normalizeEmailForDedupe,
  normalizePhone,
} from '../../src/modules/lead/lead.model';
import type {
  LeadCreateAttributes,
  LeadListFilter,
  LeadPatchAttributes,
  LeadRecord,
  LeadRepository,
} from '../../src/modules/lead/lead.repository';
import { createLeadService, type LeadSideEffects } from '../../src/modules/lead/lead.service';

/* ------------------------------------------------------------------ *
 * In-memory repository. No database, no mongoose.
 * ------------------------------------------------------------------ */

function objectId(seed: number): string {
  return seed.toString(16).padStart(24, '0');
}

function baseRecord(id: string, attributes: LeadCreateAttributes): LeadRecord {
  const now = new Date('2026-01-01T00:00:00.000Z');
  return {
    id,
    name: attributes.name ?? '',
    email: attributes.email,
    emailNormalized: attributes.emailNormalized ?? '',
    phone: attributes.phone ?? '',
    phoneNormalized: attributes.phoneNormalized ?? '',
    company: attributes.company ?? '',
    website: attributes.website ?? '',
    message: attributes.message ?? '',
    status: attributes.status ?? 'new',
    qualification: attributes.qualification ?? 'unreviewed',
    ownerId: attributes.ownerId ?? null,
    source: attributes.source ?? 'website',
    sourceDetail: attributes.sourceDetail ?? '',
    sourcePath: attributes.sourcePath ?? '',
    utm: { source: '', medium: '', campaign: '', term: '', content: '', ...attributes.utm },
    meta: { ip: '', userAgent: '', referer: '', ...attributes.meta },
    externalId: attributes.externalId ?? '',
    consent: { marketing: false, capturedAt: null, ip: '', basis: 'none', source: '', ...attributes.consent },
    emailStatus: attributes.emailStatus ?? 'active',
    customFields: attributes.customFields ?? {},
    tags: [...(attributes.tags ?? [])],
    firstTouchAt: attributes.firstTouchAt ?? null,
    lastActivityAt: attributes.lastActivityAt ?? null,
    convertedAt: attributes.convertedAt ?? null,
    followUpAt: attributes.followUpAt ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

function createFakeRepository(): LeadRepository & { all(): LeadRecord[] } {
  const rows = new Map<string, LeadRecord>();
  let sequence = 0;

  return {
    all: () => [...rows.values()],

    async create(attributes) {
      sequence += 1;
      const id = objectId(sequence);
      const duplicate = [...rows.values()].some(
        (row) =>
          !!attributes.externalId &&
          row.externalId === attributes.externalId &&
          row.source === (attributes.source ?? 'website'),
      );
      if (duplicate) throw new ConflictError('duplicate external id');
      const record = baseRecord(id, attributes);
      rows.set(id, record);
      return record;
    },

    async findById(id) {
      return rows.get(id) ?? null;
    },

    async findByExternalId(source, externalId) {
      if (!externalId) return null;
      return [...rows.values()].find((row) => row.source === source && row.externalId === externalId) ?? null;
    },

    async findByEmailNormalized(emailNormalized) {
      return [...rows.values()].find((row) => row.emailNormalized === emailNormalized) ?? null;
    },

    async list(filter: LeadListFilter) {
      let items = [...rows.values()];
      if (filter.status) items = items.filter((row) => row.status === filter.status);
      if (filter.qualification) items = items.filter((row) => row.qualification === filter.qualification);
      if (filter.source) items = items.filter((row) => row.source === filter.source);
      if (filter.tag) items = items.filter((row) => row.tags.includes(filter.tag as string));
      if ('ownerId' in filter) items = items.filter((row) => row.ownerId === filter.ownerId);
      if (filter.search) {
        const needle = filter.search.toLowerCase();
        items = items.filter((row) => `${row.name} ${row.email} ${row.company}`.toLowerCase().includes(needle));
      }
      const total = items.length;
      const start = (filter.page - 1) * filter.pageSize;
      return {
        items: items.slice(start, start + filter.pageSize),
        total,
        page: filter.page,
        pageSize: filter.pageSize,
      };
    },

    async updateById(id, patch: LeadPatchAttributes) {
      const current = rows.get(id);
      if (!current) return null;
      // Mirrors the Mongo repository: the dedupe keys are re-derived on write.
      const derived: Partial<LeadRecord> = {};
      if (typeof patch.email === 'string') {
        derived.email = normalizeEmail(patch.email);
        derived.emailNormalized = normalizeEmailForDedupe(patch.email);
      }
      if (typeof patch.phone === 'string') derived.phoneNormalized = normalizePhone(patch.phone);

      const updated: LeadRecord = {
        ...current,
        ...(patch as Partial<LeadRecord>),
        ...derived,
        updatedAt: new Date(),
      };
      rows.set(id, updated);
      return updated;
    },

    async deleteById(id) {
      return rows.delete(id);
    },
  };
}

type Change = { type: string; leadId: string; detail: Record<string, unknown> };

function createHarness() {
  const repository = createFakeRepository();
  const changes: Change[] = [];
  const sideEffects: LeadSideEffects = {
    onChange: async (change) => {
      changes.push(change);
    },
  };
  return { repository, changes, service: createLeadService(repository, sideEffects) };
}

/* ------------------------------------------------------------------ *
 * Normalizers
 * ------------------------------------------------------------------ */

describe('normalizers', () => {
  it('trims and lowercases an address for storage', () => {
    expect(normalizeEmail('  Owner@XpertPPC.com ')).toBe('owner@xpertppc.com');
    expect(normalizeEmail(undefined)).toBe('');
  });

  it('folds gmail dots, plus suffixes and the googlemail alias to one dedupe key', () => {
    const canonical = 'jdoe@gmail.com';
    expect(normalizeEmailForDedupe('j.doe@gmail.com')).toBe(canonical);
    expect(normalizeEmailForDedupe('J.D.o.e+offer@gmail.com')).toBe(canonical);
    expect(normalizeEmailForDedupe('jdoe+2026@googlemail.com')).toBe(canonical);
  });

  it('collapses a decorated gmail address onto the plain one', () => {
    expect(normalizeEmailForDedupe('First.Last+tag@gmail.com')).toBe(
      normalizeEmailForDedupe('firstlast@gmail.com'),
    );
  });

  it('leaves non-google addresses alone, where dots and plus are significant', () => {
    expect(normalizeEmailForDedupe('first.last+tag@outlook.com')).toBe('first.last+tag@outlook.com');
    expect(normalizeEmailForDedupe('not-an-address')).toBe('not-an-address');
    expect(normalizeEmailForDedupe('')).toBe('');
  });

  it('resolves every Pakistani mobile form to one E.164 number', () => {
    expect(normalizePhone('0300 1234567')).toBe('+923001234567');
    expect(normalizePhone('03001234567')).toBe('+923001234567');
    expect(normalizePhone('3001234567')).toBe('+923001234567');
    expect(normalizePhone('+92 300 123 4567')).toBe('+923001234567');
    expect(normalizePhone('0092-300-1234567')).toBe('+923001234567');
    expect(normalizePhone('923001234567')).toBe('+923001234567');
  });

  it('keeps an explicit country code and refuses to guess at anything else', () => {
    expect(normalizePhone('+1 (415) 555-0100')).toBe('+14155550100');
    expect(normalizePhone('555-0100')).toBe('5550100');
    expect(normalizePhone('   ')).toBe('');
    expect(normalizePhone(null)).toBe('');
  });
});

/* ------------------------------------------------------------------ *
 * createLead
 * ------------------------------------------------------------------ */

describe('createLead', () => {
  let harness: ReturnType<typeof createHarness>;
  beforeEach(() => {
    harness = createHarness();
  });

  it('normalizes the address, stamps first touch and announces the creation', async () => {
    const before = Date.now();
    const lead = await harness.service.createLead({
      email: '  J.Doe+promo@Gmail.com ',
      phone: '0300 1234567',
      tags: [' Toolkit ', 'toolkit', 'VIP'],
      source: 'toolkit',
      sourceDetail: 'audit-form',
    });

    expect(lead.email).toBe('j.doe+promo@gmail.com');
    expect(lead.emailNormalized).toBe('jdoe@gmail.com');
    expect(lead.phoneNormalized).toBe('+923001234567');
    expect(lead.tags).toEqual(['toolkit', 'vip']);
    expect(lead.status).toBe('new');
    expect(lead.qualification).toBe('unreviewed');
    expect(lead.firstTouchAt?.getTime()).toBeGreaterThanOrEqual(before);

    expect(harness.changes).toEqual([
      { type: 'lead_created', leadId: lead.id, detail: { source: 'toolkit', sourceDetail: 'audit-form' } },
    ]);
  });

  it('rejects a blank address with a ValidationError', async () => {
    await expect(harness.service.createLead({ email: '   ' })).rejects.toBeInstanceOf(ValidationError);
    expect(harness.changes).toHaveLength(0);
  });

  it('refuses a second lead with the same external id from the same source', async () => {
    await harness.service.createLead({ email: 'a@b.com', source: 'import', externalId: 'crm-1' });
    await expect(
      harness.service.createLead({ email: 'c@d.com', source: 'import', externalId: 'crm-1' }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('allows the same external id under a different source', async () => {
    await harness.service.createLead({ email: 'a@b.com', source: 'import', externalId: 'crm-1' });
    const second = await harness.service.createLead({ email: 'c@d.com', source: 'api', externalId: 'crm-1' });
    expect(second.externalId).toBe('crm-1');
  });
});

/* ------------------------------------------------------------------ *
 * updateLead
 * ------------------------------------------------------------------ */

describe('updateLead', () => {
  let harness: ReturnType<typeof createHarness>;
  let leadId: string;

  beforeEach(async () => {
    harness = createHarness();
    const lead = await harness.service.createLead({
      email: 'owner@acme.test',
      name: 'Ada',
      company: 'Acme',
      utm: { source: 'google', campaign: 'brand' },
    });
    leadId = lead.id;
    harness.changes.length = 0;
  });

  it('reports only the fields that actually moved', async () => {
    const result = await harness.service.updateLead(leadId, {
      name: 'Ada Lovelace',
      company: 'Acme',
      message: 'Needs a Google Ads audit.',
    });

    expect(result.changed.sort()).toEqual(['message', 'name']);
    expect(result.lead.name).toBe('Ada Lovelace');
    expect(harness.changes).toEqual([
      { type: 'lead_updated', leadId, detail: { changed: result.changed } },
    ]);
  });

  it('writes nothing and announces nothing when the patch changes nothing', async () => {
    const result = await harness.service.updateLead(leadId, { name: 'Ada', company: 'Acme' });
    expect(result.changed).toEqual([]);
    expect(harness.changes).toHaveLength(0);
  });

  it('merges a subdocument instead of replacing it', async () => {
    const result = await harness.service.updateLead(leadId, { utm: { medium: 'cpc' } });
    expect(result.changed).toEqual(['utm']);
    expect(result.lead.utm).toEqual({
      source: 'google',
      medium: 'cpc',
      campaign: 'brand',
      term: '',
      content: '',
    });
  });

  it('re-derives the dedupe key when the address changes', async () => {
    const result = await harness.service.updateLead(leadId, { email: 'A.D.A+news@googlemail.com' });
    expect(result.changed).toEqual(['email']);
    expect(result.lead.email).toBe('a.d.a+news@googlemail.com');
    expect(result.lead.emailNormalized).toBe('ada@gmail.com');
  });

  it('raises NotFoundError for a lead that does not exist', async () => {
    await expect(harness.service.updateLead(objectId(999), { name: 'ghost' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

/* ------------------------------------------------------------------ *
 * Status and qualification are independent axes
 * ------------------------------------------------------------------ */

describe('status and qualification independence', () => {
  let harness: ReturnType<typeof createHarness>;
  let leadId: string;

  beforeEach(async () => {
    harness = createHarness();
    const lead = await harness.service.createLead({ email: 'lead@acme.test' });
    leadId = lead.id;
    harness.changes.length = 0;
  });

  it('moves status without touching qualification', async () => {
    await harness.service.changeQualification(leadId, 'real');
    harness.changes.length = 0;

    const result = await harness.service.changeStatus(leadId, 'contacted');
    expect(result.from).toBe('new');
    expect(result.to).toBe('contacted');

    // Assert on what was stored, not only on what the call returned.
    const stored = await harness.service.getLead(leadId);
    expect(stored.status).toBe('contacted');
    expect(stored.qualification).toBe('real');
    expect(harness.changes).toEqual([
      { type: 'status_changed', leadId, detail: { from: 'new', to: 'contacted' } },
    ]);
  });

  it('moves qualification without touching status or the conversion stamp', async () => {
    await harness.service.changeStatus(leadId, 'converted');
    const stampedAt = (await harness.service.getLead(leadId)).convertedAt;
    harness.changes.length = 0;

    const converted = await harness.service.changeQualification(leadId, 'spam');
    expect(converted.from).toBe('unreviewed');
    expect(converted.to).toBe('spam');

    // A lead can be converted and later found to be spam; the pipeline history stands.
    const stored = await harness.service.getLead(leadId);
    expect(stored.qualification).toBe('spam');
    expect(stored.status).toBe('converted');
    expect(stored.convertedAt?.getTime()).toBe(stampedAt?.getTime());
    expect(harness.changes).toEqual([
      { type: 'qualification_changed', leadId, detail: { from: 'unreviewed', to: 'spam' } },
    ]);
  });

  it('stamps convertedAt on conversion and never rewrites it', async () => {
    const first = await harness.service.changeStatus(leadId, 'converted');
    const stamped = first.lead.convertedAt;
    expect(stamped).toBeInstanceOf(Date);

    await harness.service.changeStatus(leadId, 'closed');
    const reconverted = await harness.service.changeStatus(leadId, 'converted');
    expect(reconverted.lead.convertedAt?.getTime()).toBe(stamped?.getTime());
  });

  it('leaves convertedAt unset for every other status', async () => {
    const result = await harness.service.changeStatus(leadId, 'not_interested');
    expect(result.lead.convertedAt).toBeNull();
  });

  it('treats a move to the current value as a no-op', async () => {
    const status = await harness.service.changeStatus(leadId, 'new');
    const qualification = await harness.service.changeQualification(leadId, 'unreviewed');
    expect(status.changed).toBe(false);
    expect(qualification.changed).toBe(false);
    expect(harness.changes).toHaveLength(0);
  });

  it('raises NotFoundError on both axes for a missing lead', async () => {
    await expect(harness.service.changeStatus(objectId(999), 'contacted')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(harness.service.changeQualification(objectId(999), 'spam')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

/* ------------------------------------------------------------------ *
 * Ownership and tags
 * ------------------------------------------------------------------ */

describe('assignOwner', () => {
  let harness: ReturnType<typeof createHarness>;
  let leadId: string;

  beforeEach(async () => {
    harness = createHarness();
    leadId = (await harness.service.createLead({ email: 'lead@acme.test' })).id;
    harness.changes.length = 0;
  });

  it('reports who held the lead before', async () => {
    const owner = objectId(7);
    const assigned = await harness.service.assignOwner(leadId, owner);
    expect(assigned).toMatchObject({ previousOwnerId: null, ownerId: owner, changed: true });

    const unassigned = await harness.service.assignOwner(leadId, null);
    expect(unassigned).toMatchObject({ previousOwnerId: owner, ownerId: null, changed: true });
    expect(harness.changes.map((change) => change.type)).toEqual(['owner_assigned', 'owner_assigned']);
  });

  it('reports changed: false when the owner is already the one asked for', async () => {
    const owner = objectId(7);
    await harness.service.assignOwner(leadId, owner);
    harness.changes.length = 0;

    const repeat = await harness.service.assignOwner(leadId, owner);
    expect(repeat).toMatchObject({ previousOwnerId: owner, ownerId: owner, changed: false });
    expect(harness.changes).toHaveLength(0);
  });

  it('reports changed: false when an unassigned lead is unassigned again', async () => {
    const repeat = await harness.service.assignOwner(leadId, null);
    expect(repeat).toMatchObject({ previousOwnerId: null, ownerId: null, changed: false });
    expect(harness.changes).toHaveLength(0);
  });

  it('rejects an owner id that is not an object id', async () => {
    await expect(harness.service.assignOwner(leadId, 'not-an-id')).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('tags', () => {
  let harness: ReturnType<typeof createHarness>;
  let leadId: string;

  beforeEach(async () => {
    harness = createHarness();
    leadId = (await harness.service.createLead({ email: 'lead@acme.test' })).id;
    harness.changes.length = 0;
  });

  it('adds and removes a normalized tag exactly once', async () => {
    const added = await harness.service.addTag(leadId, '  Priority  ');
    expect(added.tag).toBe('priority');
    expect(added.lead.tags).toEqual(['priority']);

    const again = await harness.service.addTag(leadId, 'PRIORITY');
    expect(again.changed).toBe(false);

    const removed = await harness.service.removeTag(leadId, 'priority');
    expect(removed.lead.tags).toEqual([]);

    const removedAgain = await harness.service.removeTag(leadId, 'priority');
    expect(removedAgain.changed).toBe(false);

    expect(harness.changes.map((change) => change.type)).toEqual(['tag_added', 'tag_removed']);
  });

  it('rejects an empty tag', async () => {
    await expect(harness.service.addTag(leadId, '   ')).rejects.toBeInstanceOf(ValidationError);
  });
});

/* ------------------------------------------------------------------ *
 * Reads, deletes and the side-effect contract
 * ------------------------------------------------------------------ */

describe('reads and deletes', () => {
  it('raises NotFoundError rather than returning null', async () => {
    const { service } = createHarness();
    await expect(service.getLead(objectId(42))).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.deleteLead(objectId(42))).rejects.toBeInstanceOf(NotFoundError);
  });

  it('paginates a list', async () => {
    const { service } = createHarness();
    for (let index = 0; index < 5; index += 1) {
      await service.createLead({ email: `lead${index}@acme.test` });
    }
    const page = await service.listLeads({ page: 2, pageSize: 2 });
    expect(page.total).toBe(5);
    expect(page.items).toHaveLength(2);
  });

  it('deletes an existing lead', async () => {
    const { service } = createHarness();
    const lead = await service.createLead({ email: 'gone@acme.test' });
    await expect(service.deleteLead(lead.id)).resolves.toEqual({ id: lead.id, deleted: true });
  });
});

describe('side effects', () => {
  it('does not fail a committed mutation when the hook throws', async () => {
    const repository = createFakeRepository();
    const onChange = vi.fn().mockRejectedValue(new Error('activity log is down'));
    const service = createLeadService(repository, { onChange });

    const lead = await service.createLead({ email: 'resilient@acme.test' });
    expect(lead.id).toBeTruthy();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('works with no hook attached at all', async () => {
    const service = createLeadService(createFakeRepository());
    await expect(service.createLead({ email: 'standalone@acme.test' })).resolves.toMatchObject({
      status: 'new',
    });
  });
});
