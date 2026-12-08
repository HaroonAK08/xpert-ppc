import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { API_KEY_SCOPES } from '../../contracts';

/**
 * A key is stored the way a password is: only its SHA-256 digest. `select: false`
 * keeps the digest out of every query that does not explicitly ask for it, so a
 * careless `listKeys()` cannot leak the one value an attacker needs to forge a
 * comparison. The raw key exists exactly once, in the response to its own
 * creation, and is unrecoverable afterwards.
 *
 * `prefix` is the first 8 characters of the raw key. It is public by design: it
 * narrows the lookup to a handful of rows (so verification is one indexed query
 * rather than a full scan) and gives operators something to recognise a key by
 * in a list without ever seeing the secret.
 */
const apiKeySchema = new Schema(
  {
    label: { type: String, required: true, trim: true, maxlength: 120 },
    hash: { type: String, required: true, select: false },
    prefix: { type: String, required: true, trim: true, index: true },
    scopes: { type: [String], enum: API_KEY_SCOPES, default: () => [] },
    lastUsedAt: { type: Date, default: null },
    /** Null means live. Revocation is a tombstone, never a delete: a key that
     *  was used must remain explainable after it is turned off. */
    revokedAt: { type: Date, default: null },
    /** Opaque subject of the issuing token. Not an ObjectId ref, because the
     *  identity provider for this engine is not settled yet. */
    createdBy: { type: String, trim: true, maxlength: 120, default: '' },
  },
  { timestamps: true },
);

export type ApiKeyAttributes = InferSchemaType<typeof apiKeySchema>;
export type ApiKeyDocument = mongoose.HydratedDocument<ApiKeyAttributes>;

/** Vitest re-imports modules per file; reuse the compiled model if it exists. */
export const ApiKey: Model<ApiKeyAttributes> =
  (mongoose.models.ApiKey as Model<ApiKeyAttributes> | undefined) ??
  mongoose.model<ApiKeyAttributes>('ApiKey', apiKeySchema);

export { apiKeySchema };
