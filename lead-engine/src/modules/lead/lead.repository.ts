import mongoose, { type FilterQuery, type Model } from 'mongoose';
import type { EmailStatus, LeadQualification, LeadSource, LeadStatus } from '../../contracts';
import { ConflictError } from '../../core/errors';
import {
  Lead,
  normalizeEmail,
  normalizeEmailForDedupe,
  normalizePhone,
  type LeadAttributes,
} from './lead.model';

/**
 * The shape the service and everything above it work with: plain data, string
 * ids, no mongoose. Keeping the persistence type out of the service is what lets
 * the unit tests run a fake repository with no database at all.
 */
export type LeadRecord = {
  id: string;
  name: string;
  email: string;
  emailNormalized: string;
  phone: string;
  phoneNormalized: string;
  company: string;
  website: string;
  message: string;
  status: LeadStatus;
  qualification: LeadQualification;
  ownerId: string | null;
  source: LeadSource;
  sourceDetail: string;
  sourcePath: string;
  utm: { source: string; medium: string; campaign: string; term: string; content: string };
  meta: { ip: string; userAgent: string; referer: string };
  externalId: string;
  consent: { marketing: boolean; capturedAt: Date | null; ip: string; basis: string; source: string };
  emailStatus: EmailStatus;
  customFields: Record<string, unknown>;
  tags: string[];
  firstTouchAt: Date | null;
  lastActivityAt: Date | null;
  convertedAt: Date | null;
  followUpAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/** Everything a caller may set. Only generated fields are excluded. */
export type LeadWritable = Omit<LeadRecord, 'id' | 'createdAt' | 'updatedAt'>;

/**
 * Subdocuments arrive partially filled — a capture form sends `utm.source` with
 * no `utm.term`. Mongo fills the rest from the schema defaults on create, and
 * the service merges against the stored document on update.
 */
export type LeadSubdocumentInput = {
  utm?: Partial<LeadRecord['utm']>;
  meta?: Partial<LeadRecord['meta']>;
  consent?: Partial<LeadRecord['consent']>;
};

type PartialLeadFields = Omit<Partial<LeadWritable>, 'utm' | 'meta' | 'consent'> & LeadSubdocumentInput;

export type LeadCreateAttributes = PartialLeadFields & { email: string };
export type LeadPatchAttributes = PartialLeadFields;

export type LeadListFilter = {
  status?: LeadStatus;
  qualification?: LeadQualification;
  source?: LeadSource;
  /** `null` means "unassigned"; omit the key to not filter on owner at all. */
  ownerId?: string | null;
  tag?: string;
  search?: string;
  page: number;
  pageSize: number;
};

export type LeadListResult = {
  items: LeadRecord[];
  total: number;
  page: number;
  pageSize: number;
};

export interface LeadRepository {
  create(attributes: LeadCreateAttributes): Promise<LeadRecord>;
  findById(id: string): Promise<LeadRecord | null>;
  findByExternalId(source: LeadSource, externalId: string): Promise<LeadRecord | null>;
  findByEmailNormalized(emailNormalized: string): Promise<LeadRecord | null>;
  list(filter: LeadListFilter): Promise<LeadListResult>;
  updateById(id: string, patch: LeadPatchAttributes): Promise<LeadRecord | null>;
  deleteById(id: string): Promise<boolean>;
}

/* ------------------------------------------------------------------ *
 * Mongo implementation
 * ------------------------------------------------------------------ */

type LeadLean = LeadAttributes & {
  _id: mongoose.Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

function toRecord(document: LeadLean): LeadRecord {
  return {
    id: document._id.toString(),
    name: document.name ?? '',
    email: document.email,
    emailNormalized: document.emailNormalized ?? '',
    phone: document.phone ?? '',
    phoneNormalized: document.phoneNormalized ?? '',
    company: document.company ?? '',
    website: document.website ?? '',
    message: document.message ?? '',
    status: (document.status ?? 'new') as LeadStatus,
    qualification: (document.qualification ?? 'unreviewed') as LeadQualification,
    ownerId: document.ownerId ? document.ownerId.toString() : null,
    source: (document.source ?? 'website') as LeadSource,
    sourceDetail: document.sourceDetail ?? '',
    sourcePath: document.sourcePath ?? '',
    utm: {
      source: document.utm?.source ?? '',
      medium: document.utm?.medium ?? '',
      campaign: document.utm?.campaign ?? '',
      term: document.utm?.term ?? '',
      content: document.utm?.content ?? '',
    },
    meta: {
      ip: document.meta?.ip ?? '',
      userAgent: document.meta?.userAgent ?? '',
      referer: document.meta?.referer ?? '',
    },
    externalId: document.externalId ?? '',
    consent: {
      marketing: document.consent?.marketing ?? false,
      capturedAt: document.consent?.capturedAt ?? null,
      ip: document.consent?.ip ?? '',
      basis: document.consent?.basis ?? 'none',
      source: document.consent?.source ?? '',
    },
    emailStatus: (document.emailStatus ?? 'active') as EmailStatus,
    // Mixed on the schema; the cast is the one place that untyped bag re-enters types.
    customFields: (document.customFields ?? {}) as Record<string, unknown>,
    tags: [...(document.tags ?? [])],
    firstTouchAt: document.firstTouchAt ?? null,
    lastActivityAt: document.lastActivityAt ?? null,
    convertedAt: document.convertedAt ?? null,
    followUpAt: document.followUpAt ?? null,
    createdAt: document.createdAt ?? new Date(0),
    updatedAt: document.updatedAt ?? new Date(0),
  };
}

/** Mongo's duplicate-key error code. */
const DUPLICATE_KEY = 11000;

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: number }).code === DUPLICATE_KEY;
}

function toObjectIdOrNull(value: string | null | undefined): mongoose.Types.ObjectId | null {
  if (!value || !mongoose.isValidObjectId(value)) return null;
  return new mongoose.Types.ObjectId(value);
}

/**
 * Mongo's `$set` takes subdocuments whole; the service has already merged them.
 * The dedupe keys are re-derived here because `findByIdAndUpdate` never runs the
 * document's `pre('validate')` hook — leaving them stale would quietly break
 * deduplication for every lead that ever changed its address.
 */
function toUpdateDocument(patch: LeadPatchAttributes): Record<string, unknown> {
  const update: Record<string, unknown> = { ...patch };
  if ('ownerId' in patch) update.ownerId = toObjectIdOrNull(patch.ownerId);
  if (typeof patch.email === 'string') {
    update.email = normalizeEmail(patch.email);
    update.emailNormalized = normalizeEmailForDedupe(patch.email);
  }
  if (typeof patch.phone === 'string') update.phoneNormalized = normalizePhone(patch.phone);
  return update;
}

export function createLeadRepository(model: Model<LeadAttributes> = Lead): LeadRepository {
  return {
    async create(attributes) {
      try {
        const created = await model.create(toUpdateDocument(attributes) as Partial<LeadAttributes>);
        return toRecord(created.toObject() as LeadLean);
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          throw new ConflictError('A lead with that external id already exists for this source.', {
            source: attributes.source ?? 'website',
            externalId: attributes.externalId ?? '',
          });
        }
        throw error;
      }
    },

    async findById(id) {
      if (!mongoose.isValidObjectId(id)) return null;
      const found = await model.findById(id).lean<LeadLean | null>().exec();
      return found ? toRecord(found) : null;
    },

    async findByExternalId(source, externalId) {
      if (!externalId) return null;
      const found = await model.findOne({ source, externalId }).lean<LeadLean | null>().exec();
      return found ? toRecord(found) : null;
    },

    async findByEmailNormalized(emailNormalized) {
      if (!emailNormalized) return null;
      const found = await model
        .findOne({ emailNormalized })
        .sort({ createdAt: -1 })
        .lean<LeadLean | null>()
        .exec();
      return found ? toRecord(found) : null;
    },

    async list(filter) {
      const query: FilterQuery<LeadAttributes> = {};
      if (filter.status) query.status = filter.status;
      if (filter.qualification) query.qualification = filter.qualification;
      if (filter.source) query.source = filter.source;
      if (filter.tag) query.tags = filter.tag;
      if ('ownerId' in filter) {
        query.ownerId = filter.ownerId === null ? null : toObjectIdOrNull(filter.ownerId);
      }
      // Uses the text index; a regex scan over four fields would not survive growth.
      if (filter.search) query.$text = { $search: filter.search };

      const skip = (filter.page - 1) * filter.pageSize;
      const [items, total] = await Promise.all([
        model
          .find(query)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(filter.pageSize)
          .lean<LeadLean[]>()
          .exec(),
        model.countDocuments(query).exec(),
      ]);

      return { items: items.map(toRecord), total, page: filter.page, pageSize: filter.pageSize };
    },

    async updateById(id, patch) {
      if (!mongoose.isValidObjectId(id)) return null;
      try {
        const updated = await model
          .findByIdAndUpdate(id, { $set: toUpdateDocument(patch) }, { new: true, runValidators: true })
          .lean<LeadLean | null>()
          .exec();
        return updated ? toRecord(updated) : null;
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          throw new ConflictError('A lead with that external id already exists for this source.');
        }
        throw error;
      }
    },

    async deleteById(id) {
      if (!mongoose.isValidObjectId(id)) return false;
      const result = await model.deleteOne({ _id: id }).exec();
      return result.deletedCount === 1;
    },
  };
}
