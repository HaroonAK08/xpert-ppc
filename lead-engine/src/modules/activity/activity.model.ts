import { Schema, Types, model, type HydratedDocument, type Model } from 'mongoose';
import { ACTIVITY_ACTIONS, ACTOR_TYPES, type ActivityAction, type ActorType } from '../../contracts';

/**
 * The lead audit log. Append-only by construction: every entry is a statement
 * about something that already happened, so there is no legitimate reason to
 * edit one. An audit log that can be silently rewritten is not an audit log.
 */
export interface LeadActivityAttrs {
  leadId: Types.ObjectId;
  actorType: ActorType;
  /** Null for non-human actors (system, automation, sequence). */
  actorId: string | null;
  /**
   * Denormalised on purpose. Joining to users at read time means a deleted or
   * renamed user retroactively changes history; the name as it was at the time
   * is the fact we want to keep.
   */
  actorName: string;
  action: ActivityAction;
  metadata: Record<string, unknown>;
  /** The request id that caused this, so an effect traces back to its cause. */
  correlationId: string | null;
  createdAt: Date;
}

export type LeadActivityDocument = HydratedDocument<LeadActivityAttrs>;

const leadActivitySchema = new Schema<LeadActivityAttrs>(
  {
    leadId: { type: Schema.Types.ObjectId, required: true, index: true },
    actorType: { type: String, enum: ACTOR_TYPES, required: true, default: 'system' },
    actorId: { type: String, default: null },
    actorName: { type: String, required: true, trim: true, maxlength: 200 },
    action: { type: String, enum: ACTIVITY_ACTIONS, required: true, index: true },
    metadata: { type: Schema.Types.Mixed, default: () => ({}) },
    correlationId: { type: String, default: null },
  },
  {
    // No updatedAt: a row that never changes has nothing to record there, and its
    // presence would imply edits are expected.
    timestamps: { createdAt: true, updatedAt: false },
    // Keep `metadata: {}` on disk rather than letting Mongoose strip it, so the
    // field is always present and readers never special-case `undefined`.
    minimize: false,
    versionKey: false,
  },
);

// Timeline for one lead, newest first — the dominant read.
leadActivitySchema.index({ leadId: 1, createdAt: -1 });
// Cross-lead reporting: "every status_changed this week".
leadActivitySchema.index({ action: 1, createdAt: -1 });
// Global recent feed / retention sweeps.
leadActivitySchema.index({ createdAt: -1 });

const IMMUTABLE =
  'Lead activity is append-only. Entries cannot be updated or deleted; use purgeActivityForLead() when a lead is deleted.';

function refuseMutation(): never {
  throw new Error(IMMUTABLE);
}

// Query middleware. Throwing here rejects the operation's promise, so a caller
// that tries to rewrite history gets a hard failure rather than a silent edit.
leadActivitySchema.pre('findOneAndUpdate', refuseMutation);
leadActivitySchema.pre('findOneAndReplace', refuseMutation);
leadActivitySchema.pre('findOneAndDelete', refuseMutation);
leadActivitySchema.pre('replaceOne', refuseMutation);
leadActivitySchema.pre('updateMany', refuseMutation);
leadActivitySchema.pre('deleteMany', refuseMutation);
// updateOne/deleteOne exist as both document and query middleware and the default
// changed between Mongoose majors, so both forms are registered explicitly.
leadActivitySchema.pre('updateOne', { document: true, query: true }, refuseMutation);
leadActivitySchema.pre('deleteOne', { document: true, query: true }, refuseMutation);

// save() is allowed only for the initial insert.
leadActivitySchema.pre('save', function (this: LeadActivityDocument) {
  if (!this.isNew) refuseMutation();
});

export const LeadActivity: Model<LeadActivityAttrs> =
  (model<LeadActivityAttrs>('LeadActivity', leadActivitySchema));

/**
 * The ONE sanctioned delete path, used when a lead itself is deleted.
 *
 * Why it exists: keeping activity for a lead that no longer exists leaves
 * orphaned personal data (actor names, note text, email subjects) with nothing
 * to govern its retention — a GDPR erasure request on a lead has to reach it.
 *
 * Why it goes through the native driver: the schema's deleteMany hook refuses
 * every delete, and that refusal is the point. Rather than add an escape hatch
 * (a flag, an option) that any caller could set, this drops to
 * `collection.deleteMany`, which bypasses Mongoose middleware entirely. The
 * bypass is therefore visible in exactly one function instead of being an
 * argument anyone can pass.
 */
export async function purgeActivityForLead(leadId: string | Types.ObjectId): Promise<number> {
  const id = typeof leadId === 'string' ? new Types.ObjectId(leadId) : leadId;
  const result = await LeadActivity.collection.deleteMany({ leadId: id });
  return result.deletedCount ?? 0;
}
