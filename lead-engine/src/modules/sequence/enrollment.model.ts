import mongoose, { Schema, type HydratedDocument, type Model, type Types } from 'mongoose';
import { ENROLLMENT_STATUSES, UNENROLL_REASONS, type EnrollmentStatus, type UnenrollReason } from '../../contracts';

/**
 * One lead's position in one sequence.
 *
 * The row is also the lease: a worker claims a due enrollment by stamping
 * `lockedUntil`/`lockedBy` in the same atomic `findOneAndUpdate` that selects
 * it, exactly as `modules/queue` does for jobs. A worker that dies mid-step
 * writes no terminal state, its lease lapses, and the enrollment becomes
 * claimable again — there is no separate liveness bookkeeping to drift.
 */

export interface SequenceEnrollmentAttrs {
  sequenceId: Types.ObjectId;
  leadId: Types.ObjectId;
  /** Index of the step to send NEXT. Equals `steps.length` once finished. */
  currentStep: number;
  status: EnrollmentStatus;
  /** When the current step becomes due. Null whenever nothing is scheduled. */
  nextSendAt: Date | null;
  lastSentAt: Date | null;
  /** Lease expiry. Null means unheld; a past value means the holder is gone. */
  lockedUntil: Date | null;
  lockedBy: string | null;
  /** Why it stopped. Null while it is still running or merely paused. */
  stoppedReason: UnenrollReason | null;
  /** Consecutive provider failures on the current step. Reset on every success. */
  attempts: number;
  createdAt: Date;
  updatedAt: Date;
}

export type SequenceEnrollmentDocument = HydratedDocument<SequenceEnrollmentAttrs>;

const enrollmentSchema = new Schema<SequenceEnrollmentAttrs>(
  {
    sequenceId: { type: Schema.Types.ObjectId, ref: 'Sequence', required: true, index: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'Lead', required: true, index: true },
    currentStep: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ENROLLMENT_STATUSES, default: 'active', required: true },
    nextSendAt: { type: Date, default: null },
    lastSentAt: { type: Date, default: null },
    lockedUntil: { type: Date, default: null },
    lockedBy: { type: String, default: null },
    stoppedReason: { type: String, enum: [...UNENROLL_REASONS, null], default: null },
    attempts: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, minimize: false, versionKey: false, collection: 'sequence_enrollments' },
);

/**
 * THE idempotency guarantee for enrollment. Not sparse and not partial: both
 * fields are required, so every row participates and a second enrollment of the
 * same lead in the same sequence is refused by the database rather than by a
 * check that two concurrent requests can both pass.
 */
enrollmentSchema.index({ sequenceId: 1, leadId: 1 }, { unique: true });

/** The claim query, field-for-field. Every sweep tick runs it. */
enrollmentSchema.index({ status: 1, nextSendAt: 1 });

export const SequenceEnrollment: Model<SequenceEnrollmentAttrs> =
  (mongoose.models.SequenceEnrollment as Model<SequenceEnrollmentAttrs> | undefined) ??
  mongoose.model<SequenceEnrollmentAttrs>('SequenceEnrollment', enrollmentSchema);

export { enrollmentSchema };
