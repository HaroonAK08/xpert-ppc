import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { NO_CONSENT, type ConsentRecord } from '../../contracts';
import { ConflictError, NotFoundError } from '../../core/errors';
import type { LeadCreateInput, LeadRecord, LeadService } from '../lead';
import type { CaptureBody } from './capture.schemas';

/* ------------------------------------------------------------------ *
 * Idempotency storage
 * ------------------------------------------------------------------ */

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * A replay window, not a permanent ledger. The TTL index lets Mongo expire rows
 * so the collection cannot grow without bound; 24h is long enough to cover a
 * retried submission, a flaky network or a double-clicked button, and short
 * enough that a key may be reused the next day without surprising anyone.
 */
const captureIdempotencySchema = new Schema(
  {
    key: { type: String, required: true, unique: true, trim: true, maxlength: 200 },
    /** Null while the first request is still running; set once the lead exists. */
    leadId: { type: String, default: null },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { timestamps: true },
);

export type CaptureIdempotencyAttributes = InferSchemaType<typeof captureIdempotencySchema>;

export const CaptureIdempotency: Model<CaptureIdempotencyAttributes> =
  (mongoose.models.CaptureIdempotency as Model<CaptureIdempotencyAttributes> | undefined) ??
  mongoose.model<CaptureIdempotencyAttributes>('CaptureIdempotency', captureIdempotencySchema);

export type Reservation =
  /** This caller owns the key and must create the lead. */
  | { status: 'reserved' }
  /** Another request holds the key and has not finished. */
  | { status: 'in_progress' }
  /** The key already produced a lead. */
  | { status: 'completed'; leadId: string };

export interface IdempotencyStore {
  reserve(key: string, expiresAt: Date): Promise<Reservation>;
  complete(key: string, leadId: string, expiresAt: Date): Promise<void>;
  release(key: string): Promise<void>;
}

type IdempotencyLean = CaptureIdempotencyAttributes & { _id: mongoose.Types.ObjectId };

export function createIdempotencyStore(model = CaptureIdempotency): IdempotencyStore {
  return {
    /**
     * Reserve first, create second. Checking for a previous lead and then
     * creating one leaves a window in which two simultaneous retries both see
     * "nothing yet" and both create a lead — exactly the duplicate the key was
     * sent to prevent. The upsert closes that window in a single atomic write:
     * whoever inserts owns the key, everyone else gets what was already there.
     */
    async reserve(key, expiresAt) {
      const existing = await model
        .findOneAndUpdate(
          { key },
          { $setOnInsert: { key, leadId: null, expiresAt } },
          { upsert: true, new: false },
        )
        .lean<IdempotencyLean | null>()
        .exec();

      // Null means this call performed the insert.
      if (!existing) return { status: 'reserved' };

      // Mongo's TTL monitor only sweeps every 60s, so an expired row can still
      // be here. Past its expiry it is not a replay, it is garbage: take it over.
      if (existing.expiresAt.getTime() <= Date.now()) {
        await model.updateOne({ key }, { $set: { leadId: null, expiresAt } }).exec();
        return { status: 'reserved' };
      }

      if (existing.leadId) return { status: 'completed', leadId: existing.leadId };
      return { status: 'in_progress' };
    },

    async complete(key, leadId, expiresAt) {
      await model.updateOne({ key }, { $set: { leadId, expiresAt } }, { upsert: true }).exec();
    },

    async release(key) {
      await model.deleteOne({ key }).exec();
    },
  };
}

/* ------------------------------------------------------------------ *
 * Mapping
 * ------------------------------------------------------------------ */

export type CaptureContext = {
  ip: string;
  /**
   * The socket address, when it differs from `ip` (i.e. a proxy rewrote it).
   * Kept with the consent record because a visitor can choose X-Forwarded-For
   * but cannot choose the address they connected from.
   */
  socketIp?: string | undefined;
  userAgent: string;
  referer: string;
  /** The request id, so the activity row and outbox event trace back here. */
  correlationId: string | null;
  idempotencyKey?: string | null;
  /** Set when the caller presented an API key; anonymous visitors have none. */
  actor?: { id: string | null; name: string };
};

export type CaptureResult = {
  lead: LeadRecord;
  /** True when an Idempotency-Key returned the lead a previous request created. */
  replayed: boolean;
};

/**
 * Consent is built here and nowhere else. A submission is a request for a reply,
 * not permission to market: the only thing that produces `marketing: true` is an
 * explicit `consentMarketing === true`, and everything else — absent, false,
 * truthy-but-not-true — falls to NO_CONSENT. The IP and source travel with it
 * because a consent claim no one can evidence is not worth recording.
 */
export function buildConsent(body: CaptureBody, context: CaptureContext): ConsentRecord {
  if (body.consentMarketing !== true) return NO_CONSENT;
  return {
    marketing: true,
    basis: 'explicit_checkbox',
    capturedAt: new Date(),
    ip: context.ip,
    source: body.sourceTool ?? '',
  };
}

/**
 * The Phase 2 field mapping, in one pure function so it can be asserted without
 * a database. `source` is hard-coded: it describes where the engine received the
 * lead, which the sender does not get a vote on.
 */
export function buildLeadInput(body: CaptureBody, context: CaptureContext): LeadCreateInput {
  const customFields: Record<string, unknown> = {};
  if (body.service) customFields.service = body.service;

  return {
    name: body.name ?? '',
    email: body.email,
    phone: body.phone ?? '',
    company: body.company ?? '',
    website: body.website ?? '',
    message: body.message ?? '',
    source: 'toolkit',
    sourceDetail: body.sourceTool ?? '',
    sourcePath: body.sourcePath ?? '',
    utm: body.utm ?? {},
    meta: {
      ip: context.ip,
      ...(context.socketIp ? { socketIp: context.socketIp } : {}),
      userAgent: context.userAgent,
      referer: context.referer,
    },
    externalId: body.externalId ?? '',
    consent: buildConsent(body, context),
    customFields,
  };
}

/* ------------------------------------------------------------------ *
 * Service
 * ------------------------------------------------------------------ */

export type CaptureDeps = {
  /**
   * Built per request, because the side-effect wiring takes the correlation id
   * at construction: a shared instance would stamp every activity row with
   * whichever request happened to create it first.
   */
  leadServiceFor: (context: CaptureContext) => LeadService;
  idempotency?: IdempotencyStore;
};

export function createCaptureService(deps: CaptureDeps) {
  const store = deps.idempotency ?? createIdempotencyStore();

  async function findExisting(leadService: LeadService, leadId: string): Promise<LeadRecord | null> {
    try {
      return await leadService.getLead(leadId);
    } catch (error) {
      // The lead was deleted since; the key no longer points at anything.
      if (error instanceof NotFoundError) return null;
      throw error;
    }
  }

  return {
    async capture(body: CaptureBody, context: CaptureContext): Promise<CaptureResult> {
      const leadService = deps.leadServiceFor(context);
      const key = (context.idempotencyKey ?? '').trim();

      if (!key) {
        return { lead: await leadService.createLead(buildLeadInput(body, context)), replayed: false };
      }

      const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS);
      const reservation = await store.reserve(key, expiresAt);

      if (reservation.status === 'completed') {
        const existing = await findExisting(leadService, reservation.leadId);
        // A replay is a success, not a conflict: the caller asked for this lead
        // to exist, and it does. Returning 409 would push clients into retry
        // loops that do the one thing the key exists to prevent.
        if (existing) return { lead: existing, replayed: true };
      }

      if (reservation.status === 'in_progress') {
        throw new ConflictError('A submission with this Idempotency-Key is still being processed.');
      }

      let lead: LeadRecord;
      try {
        lead = await leadService.createLead(buildLeadInput(body, context));
      } catch (error) {
        // Hand the key back, or a failed submission would block its own retry
        // for 24 hours.
        await store.release(key).catch(() => undefined);
        throw error;
      }

      await store.complete(key, lead.id, expiresAt);
      return { lead, replayed: false };
    },
  };
}

export type CaptureService = ReturnType<typeof createCaptureService>;
