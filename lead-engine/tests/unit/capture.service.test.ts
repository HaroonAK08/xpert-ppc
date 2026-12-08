import { beforeEach, describe, expect, it } from 'vitest';
import { NO_CONSENT } from '../../src/contracts';
import { ConflictError, NotFoundError } from '../../src/core/errors';
import type { LeadCreateInput, LeadRecord, LeadService } from '../../src/modules/lead';
import { captureSchema, type CaptureBody } from '../../src/modules/capture/capture.schemas';
import {
  buildLeadInput,
  createCaptureService,
  type CaptureContext,
  type IdempotencyStore,
  type Reservation,
} from '../../src/modules/capture/capture.service';

const context: CaptureContext = {
  ip: '203.0.113.9',
  userAgent: 'Mozilla/5.0 (test)',
  referer: 'https://xpertppc.com/google-ads',
  correlationId: 'req-1',
};

/** Only the two methods the capture service uses need to behave. */
function createFakeLeadService() {
  const created: LeadCreateInput[] = [];
  const leads = new Map<string, LeadRecord>();
  let sequence = 0;
  let failNextCreate = false;

  const service = {
    async createLead(input: LeadCreateInput): Promise<LeadRecord> {
      if (failNextCreate) {
        failNextCreate = false;
        throw new Error('database unavailable');
      }
      sequence += 1;
      created.push(input);
      const lead = {
        ...input,
        id: `lead-${sequence}`,
        status: 'new',
        qualification: 'unreviewed',
        ownerId: null,
      } as unknown as LeadRecord;
      leads.set(lead.id, lead);
      return lead;
    },
    async getLead(id: string): Promise<LeadRecord> {
      const lead = leads.get(id);
      if (!lead) throw new NotFoundError('That lead does not exist.');
      return lead;
    },
    // The service only calls createLead and getLead; the rest of LeadService is
    // irrelevant here, so the fake is narrowed at the one boundary that needs it.
  } as unknown as LeadService;

  return {
    service,
    created,
    delete(id: string): void {
      leads.delete(id);
    },
    failNextCreate(): void {
      failNextCreate = true;
    },
  };
}

/** Mirrors the Mongo store's reserve-then-complete semantics, in memory. */
function createFakeStore() {
  const rows = new Map<string, { leadId: string | null; expiresAt: Date }>();
  const store: IdempotencyStore = {
    async reserve(key, expiresAt): Promise<Reservation> {
      const existing = rows.get(key);
      if (!existing || existing.expiresAt.getTime() <= Date.now()) {
        rows.set(key, { leadId: null, expiresAt });
        return { status: 'reserved' };
      }
      if (existing.leadId) return { status: 'completed', leadId: existing.leadId };
      return { status: 'in_progress' };
    },
    async complete(key, leadId, expiresAt): Promise<void> {
      rows.set(key, { leadId, expiresAt });
    },
    async release(key): Promise<void> {
      rows.delete(key);
    },
  };
  return { store, rows };
}

function parse(body: Record<string, unknown>): CaptureBody {
  const result = captureSchema.safeParse(body);
  if (!result.success) throw new Error(`fixture failed validation: ${result.error.message}`);
  return result.data;
}

describe('buildLeadInput — the Phase 2 field mapping', () => {
  it('maps service into customFields and sourceTool into sourceDetail', () => {
    const input = buildLeadInput(
      parse({
        name: 'Ada Lovelace',
        email: 'ada@example.com',
        company: 'Acme',
        website: 'https://acme.test',
        phone: '0300 1234567',
        message: 'Audit please',
        service: 'Google Ads Management',
        sourceTool: 'google-ads',
        sourcePath: '/google-ads-audit',
        utm: { source: 'google', campaign: 'brand' },
      }),
      context,
    );

    expect(input.customFields).toEqual({ service: 'Google Ads Management' });
    expect(input.sourceDetail).toBe('google-ads');
    expect(input.sourcePath).toBe('/google-ads-audit');
    expect(input.utm).toEqual({ source: 'google', campaign: 'brand' });
    expect(input.name).toBe('Ada Lovelace');
    expect(input.company).toBe('Acme');
    expect(input.website).toBe('https://acme.test');
    expect(input.phone).toBe('0300 1234567');
    expect(input.message).toBe('Audit please');
  });

  it('always sets source to toolkit, whatever the caller sends', () => {
    const input = buildLeadInput(parse({ email: 'ada@example.com' }), context);
    expect(input.source).toBe('toolkit');
    // There is no way to send `source` at all: the schema has no such key.
    expect(captureSchema.safeParse({ email: 'ada@example.com', source: 'manual' }).success).toBe(false);
  });

  it('takes ip, userAgent and referer from the request, not the body', () => {
    const input = buildLeadInput(parse({ email: 'ada@example.com' }), context);
    expect(input.meta).toEqual({
      ip: '203.0.113.9',
      userAgent: 'Mozilla/5.0 (test)',
      referer: 'https://xpertppc.com/google-ads',
    });
  });

  it('leaves customFields empty when no service was chosen', () => {
    expect(buildLeadInput(parse({ email: 'ada@example.com' }), context).customFields).toEqual({});
  });
});

describe('consent', () => {
  it('defaults to NO_CONSENT when the checkbox is absent', () => {
    const input = buildLeadInput(parse({ email: 'ada@example.com', sourceTool: 'google-ads' }), context);
    expect(input.consent).toEqual(NO_CONSENT);
    expect(input.consent?.marketing).toBe(false);
    expect(input.consent?.basis).toBe('none');
    expect(input.consent?.capturedAt).toBeNull();
  });

  it('refuses to infer consent from the submission itself', () => {
    // A full, enthusiastic submission is still not permission to market.
    const input = buildLeadInput(
      parse({ email: 'ada@example.com', message: 'Yes please contact me!', service: 'SEO' }),
      context,
    );
    expect(input.consent).toEqual(NO_CONSENT);
  });

  it('records basis, capturedAt, ip and source when consentMarketing is true', () => {
    const before = Date.now();
    const input = buildLeadInput(
      parse({ email: 'ada@example.com', sourceTool: 'google-ads', consentMarketing: true }),
      context,
    );

    expect(input.consent?.marketing).toBe(true);
    expect(input.consent?.basis).toBe('explicit_checkbox');
    expect(input.consent?.ip).toBe('203.0.113.9');
    expect((input.consent as { source?: string }).source).toBe('google-ads');
    const capturedAt = input.consent?.capturedAt;
    expect(capturedAt).toBeInstanceOf(Date);
    expect((capturedAt as Date).getTime()).toBeGreaterThanOrEqual(before);
  });

  it('treats an explicit false as no consent', () => {
    const input = buildLeadInput(parse({ email: 'ada@example.com', consentMarketing: false }), context);
    expect(input.consent).toEqual(NO_CONSENT);
  });

  it('rejects a non-boolean consent value rather than coercing it', () => {
    expect(captureSchema.safeParse({ email: 'ada@example.com', consentMarketing: 'yes' }).success).toBe(
      false,
    );
    expect(captureSchema.safeParse({ email: 'ada@example.com', consentMarketing: 1 }).success).toBe(false);
  });
});

describe('internal fields are not part of the public contract', () => {
  it.each([
    ['status', { status: 'converted' }],
    ['qualification', { qualification: 'real' }],
    ['ownerId', { ownerId: '507f1f77bcf86cd799439011' }],
    ['tags', { tags: ['vip'] }],
    ['emailStatus', { emailStatus: 'unsubscribed' }],
    ['source', { source: 'manual' }],
    ['consent', { consent: { marketing: true, basis: 'explicit_checkbox' } }],
  ])('rejects %s', (field, extra) => {
    const result = captureSchema.safeParse({ email: 'ada@example.com', ...extra });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.message.includes(field))).toBe(true);
    }
  });

  it('reports every bad field at once, not just the first', () => {
    const result = captureSchema.safeParse({
      email: 'not-an-email',
      website: 'x'.repeat(400),
      consentMarketing: 'yes',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const fields = result.error.issues.map((issue) => issue.path.join('.'));
      expect(fields).toEqual(expect.arrayContaining(['email', 'website', 'consentMarketing']));
    }
  });
});

describe('capture', () => {
  let leads: ReturnType<typeof createFakeLeadService>;
  let idempotency: ReturnType<typeof createFakeStore>;
  let service: ReturnType<typeof createCaptureService>;

  beforeEach(() => {
    leads = createFakeLeadService();
    idempotency = createFakeStore();
    service = createCaptureService({
      leadServiceFor: () => leads.service,
      idempotency: idempotency.store,
    });
  });

  const body = () => parse({ email: 'ada@example.com', sourceTool: 'google-ads' });

  it('creates a lead when no idempotency key is sent', async () => {
    const result = await service.capture(body(), context);
    expect(result.replayed).toBe(false);
    expect(leads.created).toHaveLength(1);
  });

  it('returns the original lead when the same key is replayed', async () => {
    const withKey = { ...context, idempotencyKey: 'form-submit-1' };
    const first = await service.capture(body(), withKey);
    const second = await service.capture(body(), withKey);

    expect(second.lead.id).toBe(first.lead.id);
    expect(second.replayed).toBe(true);
    // The replay is not a second lead.
    expect(leads.created).toHaveLength(1);
  });

  it('treats different keys as different submissions', async () => {
    await service.capture(body(), { ...context, idempotencyKey: 'a' });
    await service.capture(body(), { ...context, idempotencyKey: 'b' });
    expect(leads.created).toHaveLength(2);
  });

  it('rejects a key that another request is still holding', async () => {
    await idempotency.store.reserve('in-flight', new Date(Date.now() + 60_000));
    await expect(
      service.capture(body(), { ...context, idempotencyKey: 'in-flight' }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('hands the key back when the lead could not be created', async () => {
    leads.failNextCreate();
    await expect(service.capture(body(), { ...context, idempotencyKey: 'retry-me' })).rejects.toThrow(
      'database unavailable',
    );
    expect(idempotency.rows.has('retry-me')).toBe(false);

    // The retry succeeds instead of being blocked for 24 hours.
    const retried = await service.capture(body(), { ...context, idempotencyKey: 'retry-me' });
    expect(retried.replayed).toBe(false);
  });

  it('creates a new lead when the key points at a lead that was deleted', async () => {
    const key = { ...context, idempotencyKey: 'deleted-lead' };
    const first = await service.capture(body(), key);
    leads.delete(first.lead.id);

    const second = await service.capture(body(), key);
    expect(second.lead.id).not.toBe(first.lead.id);
    expect(second.replayed).toBe(false);
  });
});
