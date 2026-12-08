import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';
import { SUPPRESSION_REASONS, type SuppressionReason } from '../../contracts';
import { normalizeEmailForDedupe } from '../lead';

/**
 * The do-not-contact list. One row per address, keyed by the SAME normalised
 * form the lead module dedupes on — otherwise `a.b+promo@googlemail.com` could
 * unsubscribe while `ab@gmail.com` kept receiving mail, which is the same inbox
 * and therefore the same complaint.
 *
 * It is a separate collection from `leads` on purpose: an address can be
 * suppressed before a lead exists (a bounce webhook, a manual block), and it
 * must stay suppressed after the lead is deleted. Storing this flag on the lead
 * would lose it in both directions.
 */
export interface SuppressionAttrs {
  emailNormalized: string;
  reason: SuppressionReason;
  /** Where the suppression came from: 'unsubscribe_link', 'ses_webhook', 'admin'. */
  source: string;
  notes: string;
  createdAt: Date;
  updatedAt: Date;
}

export type SuppressionDocument = HydratedDocument<SuppressionAttrs>;

const suppressionSchema = new Schema<SuppressionAttrs>(
  {
    emailNormalized: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 320,
      // Unique at the database, not only in the service: a bounce webhook and a
      // manual block can race, and the second one must collide rather than
      // create a duplicate row the gate would then have to de-duplicate.
      unique: true,
      index: true,
    },
    reason: { type: String, enum: SUPPRESSION_REASONS, required: true, default: 'manual' },
    source: { type: String, trim: true, maxlength: 200, default: '' },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
  },
  { timestamps: true, minimize: false, versionKey: false },
);

// Admin listing: newest suppressions first.
suppressionSchema.index({ createdAt: -1 });
// "Show me every bounce this week" without scanning the collection.
suppressionSchema.index({ reason: 1, createdAt: -1 });

/** Single place the normalisation is applied, so no caller can store a raw address. */
export function suppressionKey(email: string | null | undefined): string {
  return normalizeEmailForDedupe(email);
}

/**
 * Vitest re-imports modules per test file and `mongoose.model()` throws
 * OverwriteModelError the second time; reuse the compiled model if present.
 */
export const Suppression: Model<SuppressionAttrs> =
  (mongoose.models.Suppression as Model<SuppressionAttrs> | undefined) ??
  mongoose.model<SuppressionAttrs>('Suppression', suppressionSchema);

export { suppressionSchema };
