import type { ActivityAction, LeadQualification, LeadSource, LeadStatus } from '../../contracts';
import { ConflictError, NotFoundError, ValidationError } from '../../core/errors';
import { normalizeEmail, normalizeEmailForDedupe, normalizePhone } from './lead.model';
import type {
  LeadCreateAttributes,
  LeadListFilter,
  LeadListResult,
  LeadPatchAttributes,
  LeadRecord,
  LeadRepository,
} from './lead.repository';

/**
 * The seam the activity and event modules plug into. This module never imports
 * them: a lead must be writable from an import script or a test with no logger
 * attached, and the dependency can only point one way.
 */
export type LeadSideEffects = {
  onChange?: (change: { type: string; leadId: string; detail: Record<string, unknown> }) => Promise<void>;
};

export type LeadCreateInput = LeadCreateAttributes;

/**
 * Status, qualification and owner are missing on purpose. Each is its own axis
 * with its own operation and its own event, and allowing a general patch to move
 * them is how the two axes start getting derived from one another.
 */
export type LeadUpdateInput = Omit<
  LeadPatchAttributes,
  'status' | 'qualification' | 'ownerId' | 'emailNormalized' | 'phoneNormalized'
>;

export type LeadChange<T> = T & { lead: LeadRecord };

const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }

  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (!deepEqual(left[key], right[key])) return false;
  }
  return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase();
}

function normalizeTags(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const tag of raw) {
    const normalized = normalizeTag(tag);
    if (normalized) seen.add(normalized);
  }
  return [...seen];
}

/**
 * Subdocuments patch field by field: sending `{utm:{medium:'cpc'}}` must not
 * erase the campaign that was captured with the lead.
 */
function mergeSubdocument(current: unknown, incoming: Record<string, unknown>): Record<string, unknown> {
  return { ...(isPlainObject(current) ? current : {}), ...incoming };
}

const SUBDOCUMENT_FIELDS = new Set(['utm', 'meta', 'consent', 'customFields']);

function normalizeUpdateValue(field: string, incoming: unknown, current: unknown): unknown {
  if (field === 'email' && typeof incoming === 'string') return normalizeEmail(incoming);
  if (field === 'phone' && typeof incoming === 'string') return incoming.trim();
  if (field === 'tags' && Array.isArray(incoming)) return normalizeTags(incoming as string[]);
  if (SUBDOCUMENT_FIELDS.has(field) && isPlainObject(incoming)) return mergeSubdocument(current, incoming);
  return incoming;
}

export function createLeadService(repository: LeadRepository, sideEffects: LeadSideEffects = {}) {
  /**
   * A side effect runs after the write is already committed, so a failure here
   * cannot be undone and must not turn a successful mutation into a 500 — the
   * client would retry and create a second lead. The hook owner is responsible
   * for its own durability and logging.
   */
  async function emit(type: ActivityAction, leadId: string, detail: Record<string, unknown>): Promise<void> {
    if (!sideEffects.onChange) return;
    try {
      await sideEffects.onChange({ type, leadId, detail });
    } catch {
      // Intentionally swallowed; see above.
    }
  }

  async function requireLead(id: string): Promise<LeadRecord> {
    const lead = await repository.findById(id);
    if (!lead) throw new NotFoundError('That lead does not exist.');
    return lead;
  }

  async function applyPatch(id: string, patch: LeadPatchAttributes): Promise<LeadRecord> {
    const updated = await repository.updateById(id, patch);
    // Null here means it was deleted between the read and the write.
    if (!updated) throw new NotFoundError('That lead does not exist.');
    return updated;
  }

  return {
    async createLead(input: LeadCreateInput): Promise<LeadRecord> {
      const email = normalizeEmail(input.email);
      if (!email) throw new ValidationError('An email address is required to create a lead.');

      const externalId = (input.externalId ?? '').trim();
      const source: LeadSource = input.source ?? 'website';

      if (externalId) {
        const existing = await repository.findByExternalId(source, externalId);
        if (existing) {
          throw new ConflictError('A lead with that external id already exists for this source.', {
            source,
            externalId,
            leadId: existing.id,
          });
        }
      }

      const now = new Date();
      const lead = await repository.create({
        ...input,
        email,
        emailNormalized: normalizeEmailForDedupe(email),
        phone: (input.phone ?? '').trim(),
        phoneNormalized: normalizePhone(input.phone),
        source,
        externalId,
        tags: normalizeTags(input.tags ?? []),
        // Capture is itself the first activity, so both stamps start together.
        firstTouchAt: input.firstTouchAt ?? now,
        lastActivityAt: input.lastActivityAt ?? now,
      });

      await emit('lead_created', lead.id, { source: lead.source, sourceDetail: lead.sourceDetail });
      return lead;
    },

    getLead(id: string): Promise<LeadRecord> {
      return requireLead(id);
    },

    listLeads(filter: LeadListFilter): Promise<LeadListResult> {
      return repository.list(filter);
    },

    /**
     * Returns the fields that actually moved, so the caller emits `lead.updated`
     * with a truthful `changed` array instead of every key the client happened
     * to send.
     */
    async updateLead(id: string, input: LeadUpdateInput): Promise<LeadChange<{ changed: string[] }>> {
      const current = await requireLead(id);

      // One cast, at the boundary: the loop is key-driven and `LeadRecord` has no
      // index signature. Every value put back is normalized above.
      const currentFields = current as unknown as Record<string, unknown>;
      const staged: Record<string, unknown> = {};
      const changed: string[] = [];

      for (const [field, value] of Object.entries(input)) {
        if (value === undefined) continue;
        const next = normalizeUpdateValue(field, value, currentFields[field]);
        if (deepEqual(next, currentFields[field])) continue;
        staged[field] = next;
        changed.push(field);
      }

      if (changed.length === 0) return { lead: current, changed: [] };

      const lead = await applyPatch(id, staged as LeadPatchAttributes);
      await emit('lead_updated', lead.id, { changed });
      return { lead, changed };
    },

    async changeStatus(
      id: string,
      to: LeadStatus,
    ): Promise<LeadChange<{ from: LeadStatus; to: LeadStatus; changed: boolean }>> {
      const current = await requireLead(id);
      const from = current.status;
      if (from === to) return { lead: current, from, to, changed: false };

      const patch: LeadPatchAttributes = { status: to };
      // Set once. Moving back out of 'converted' does not erase when it happened.
      if (to === 'converted' && !current.convertedAt) patch.convertedAt = new Date();

      const lead = await applyPatch(id, patch);
      await emit('status_changed', lead.id, { from, to });
      return { lead, from, to, changed: true };
    },

    /** Never writes `status`: the two axes are independent by contract. */
    async changeQualification(
      id: string,
      to: LeadQualification,
    ): Promise<LeadChange<{ from: LeadQualification; to: LeadQualification; changed: boolean }>> {
      const current = await requireLead(id);
      const from = current.qualification;
      if (from === to) return { lead: current, from, to, changed: false };

      const lead = await applyPatch(id, { qualification: to });
      await emit('qualification_changed', lead.id, { from, to });
      return { lead, from, to, changed: true };
    },

    async assignOwner(
      id: string,
      ownerId: string | null,
    ): Promise<LeadChange<{ previousOwnerId: string | null; ownerId: string | null; changed: boolean }>> {
      if (ownerId !== null && !OBJECT_ID_PATTERN.test(ownerId)) {
        throw new ValidationError('ownerId must be a 24-character object id, or null to unassign.');
      }

      const current = await requireLead(id);
      const previousOwnerId = current.ownerId;
      if (previousOwnerId === ownerId) {
        return { lead: current, previousOwnerId, ownerId, changed: false };
      }

      const lead = await applyPatch(id, { ownerId });
      await emit('owner_assigned', lead.id, { previousOwnerId, ownerId });
      return { lead, previousOwnerId, ownerId, changed: true };
    },

    async addTag(id: string, rawTag: string): Promise<LeadChange<{ tag: string; changed: boolean }>> {
      const tag = normalizeTag(rawTag);
      if (!tag) throw new ValidationError('A tag cannot be empty.');

      const current = await requireLead(id);
      if (current.tags.includes(tag)) return { lead: current, tag, changed: false };

      const lead = await applyPatch(id, { tags: [...current.tags, tag] });
      await emit('tag_added', lead.id, { tag });
      return { lead, tag, changed: true };
    },

    async removeTag(id: string, rawTag: string): Promise<LeadChange<{ tag: string; changed: boolean }>> {
      const tag = normalizeTag(rawTag);
      if (!tag) throw new ValidationError('A tag cannot be empty.');

      const current = await requireLead(id);
      if (!current.tags.includes(tag)) return { lead: current, tag, changed: false };

      const lead = await applyPatch(id, { tags: current.tags.filter((existing) => existing !== tag) });
      await emit('tag_removed', lead.id, { tag });
      return { lead, tag, changed: true };
    },

    async deleteLead(id: string): Promise<{ id: string; deleted: true }> {
      const deleted = await repository.deleteById(id);
      if (!deleted) throw new NotFoundError('That lead does not exist.');
      return { id, deleted: true };
    },
  };
}

export type LeadService = ReturnType<typeof createLeadService>;
