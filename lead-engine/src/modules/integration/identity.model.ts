import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { INTEGRATION_PROVIDERS } from '../../contracts';

/**
 * The mapping between one internal lead and its counterpart in one remote system.
 *
 * Kept out of the Lead document deliberately: a lead may live in several remotes
 * at once, and removing an integration must not rewrite lead records.
 */
const identitySchema = new Schema(
  {
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', required: true, index: true },
    provider: { type: String, enum: INTEGRATION_PROVIDERS, required: true },
    externalId: { type: String, required: true, trim: true },
    accountRef: { type: String, default: '', trim: true },
    lastPushedAt: { type: Date, default: null },
    lastPulledAt: { type: Date, default: null },
    /** Lets an unchanged record be skipped instead of re-pushed every sweep. */
    lastPushChecksum: { type: String, default: null },
  },
  { timestamps: true },
);

// One mapping per lead per provider account. Without this, a retry that raced
// could create a second mapping and the lead would sync to two remote records.
identitySchema.index({ leadId: 1, provider: 1, accountRef: 1 }, { unique: true });
// The reverse lookup, used when a webhook arrives carrying only a remote id.
identitySchema.index({ provider: 1, accountRef: 1, externalId: 1 }, { unique: true });

export type ExternalIdentityAttrs = InferSchemaType<typeof identitySchema>;

export const ExternalIdentityModel: Model<ExternalIdentityAttrs> =
  (mongoose.models.ExternalIdentity as Model<ExternalIdentityAttrs>) ||
  mongoose.model<ExternalIdentityAttrs>('ExternalIdentity', identitySchema);

export async function ensureIdentityIndexes(): Promise<void> {
  await ExternalIdentityModel.syncIndexes();
}
