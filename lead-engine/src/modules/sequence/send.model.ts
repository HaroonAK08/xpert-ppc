import mongoose, { Schema, type HydratedDocument, type Model, type Types } from 'mongoose';
import { DENY_REASONS, SEND_STATUSES, type DenyReason, type SendStatus } from '../../contracts';

/**
 * THE EXACTLY-ONCE LEDGER.
 *
 * One row per (enrollment, step), inserted BEFORE the provider is called. The
 * unique index is the guarantee: a crash between the insert and the provider
 * call leaves a `claimed` row, and the retry collides with it instead of
 * sending a second copy. Recording after the send would make the opposite
 * trade — a crash would be invisible and the step would go out twice.
 *
 * NOT sparse and NOT partial, deliberately. `enrollmentId` and `stepIndex` are
 * always present, so every row participates in the index. A sparse unique index
 * skips ABSENT fields, not null ones — the bug this project has already hit
 * twice (the event outbox's `dedupeKey`, then the queue's).
 */

export interface SequenceSendAttrs {
  enrollmentId: Types.ObjectId;
  leadId: Types.ObjectId;
  sequenceId: Types.ObjectId;
  stepIndex: number;
  status: SendStatus;
  providerMessageId: string | null;
  /** Why the gate refused. Null unless `status` is 'skipped'. */
  denyReason: DenyReason | null;
  error: string | null;
  sentAt: Date | null;
  createdAt: Date;
}

export type SequenceSendDocument = HydratedDocument<SequenceSendAttrs>;

const sendSchema = new Schema<SequenceSendAttrs>(
  {
    enrollmentId: { type: Schema.Types.ObjectId, ref: 'SequenceEnrollment', required: true, index: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', required: true },
    sequenceId: { type: Schema.Types.ObjectId, ref: 'Sequence', required: true },
    stepIndex: { type: Number, required: true, min: 0 },
    status: { type: String, enum: SEND_STATUSES, default: 'claimed', required: true },
    providerMessageId: { type: String, default: null },
    denyReason: { type: String, enum: [...DENY_REASONS, null], default: null },
    error: { type: String, default: null },
    sentAt: { type: Date, default: null },
  },
  {
    // createdAt only: a ledger entry is a fact about a moment, and an
    // updatedAt invites the idea that the fact can be revised.
    timestamps: { createdAt: true, updatedAt: false },
    minimize: false,
    versionKey: false,
    collection: 'sequence_sends',
  },
);

sendSchema.index({ enrollmentId: 1, stepIndex: 1 }, { unique: true });
/** "What did this sequence actually send" — the stats endpoint. */
sendSchema.index({ sequenceId: 1, status: 1 });
sendSchema.index({ leadId: 1, createdAt: -1 });

export const SequenceSend: Model<SequenceSendAttrs> =
  (mongoose.models.SequenceSend as Model<SequenceSendAttrs> | undefined) ??
  mongoose.model<SequenceSendAttrs>('SequenceSend', sendSchema);

export { sendSchema };
