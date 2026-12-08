import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';
import { EMAIL_PURPOSES, type EmailPurpose, type SequenceStep } from '../../contracts';

/**
 * A sequence is a named, ordered list of emails with delays between them.
 *
 * `purpose` is declared ONCE, on the sequence, and every step inherits it.
 * Per-step purposes were rejected: a sequence whose first mail is transactional
 * and whose third is promotional is a marketing sequence wearing a disguise, and
 * the consent decision has to be answerable before the first send, not
 * re-litigated on day seven.
 */

export const MAX_STEP_SUBJECT = 200;
export const MAX_STEP_BODY = 20_000;
export const MAX_STEPS = 50;

export interface SequenceAttrs {
  name: string;
  description: string;
  steps: SequenceStep[];
  enabled: boolean;
  /** 'marketing' makes recorded consent a precondition of every send. */
  purpose: EmailPurpose;
  /** The user id that created it, when a person did. Null for seeded/system rows. */
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type SequenceDocument = HydratedDocument<SequenceAttrs>;

const stepSchema = new Schema<SequenceStep>(
  {
    /** Hours after the PREVIOUS step; for step 0, hours after enrollment. */
    delayHours: { type: Number, required: true, min: 0 },
    subject: { type: String, required: true, trim: true, maxlength: MAX_STEP_SUBJECT },
    body: { type: String, required: true, maxlength: MAX_STEP_BODY },
  },
  { _id: false },
);

const sequenceSchema = new Schema<SequenceAttrs>(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    steps: { type: [stepSchema], default: () => [] },
    enabled: { type: Boolean, default: false, index: true },
    // enum on the field, not just in zod: the database refuses an unknown
    // purpose rather than leaving the gate to discover it. See the contract-gap
    // note about `consent.basis` in modules/mail/index.ts — same lesson.
    purpose: { type: String, enum: EMAIL_PURPOSES, required: true },
    createdBy: { type: String, default: null },
  },
  { timestamps: true, minimize: false, versionKey: false, collection: 'sequences' },
);

// Listing is "newest first, optionally only the live ones".
sequenceSchema.index({ enabled: 1, createdAt: -1 });

/** Vitest re-imports modules per file; re-registering a model throws. */
export const Sequence: Model<SequenceAttrs> =
  (mongoose.models.Sequence as Model<SequenceAttrs> | undefined) ??
  mongoose.model<SequenceAttrs>('Sequence', sequenceSchema);

export { sequenceSchema, stepSchema };
