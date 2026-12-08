/**
 * The sequence module: sequences, enrollment and the timed scheduler.
 *
 * Built ON the mail module, never around it. Nothing here calls a
 * `MailProvider` directly — every send goes through `sendToLead`, which runs
 * `checkEligibility` first. The two guarantees this module adds on top are:
 *
 *   1. EXACTLY ONCE. `sequence_sends` carries a unique (enrollmentId,
 *      stepIndex) and the row is inserted before the provider is called.
 *   2. SEND-TIME CONSENT. The gate runs again at send, not only at enrollment,
 *      because a seven-day sequence outlives the decision that started it.
 *
 * ---------------------------------------------------------------------------
 * CONTRACT GAPS observed while building (for the orchestrator to decide on):
 *
 * 1. `UNENROLL_REASONS` has no value for "the provider kept failing". A step
 *    that exhausts MAX_STEP_ATTEMPTS stops the enrollment under 'manual', which
 *    reads as though a person did it. A `send_failed` reason would be honest.
 * 2. `UNENROLL_REASONS` has no value for "the sequence was deleted". Deleting a
 *    sequence and disabling one both report 'sequence_disabled'; the metadata
 *    carries `deleted: true` to tell them apart.
 * 3. `UNENROLL_REASONS` has no 'bounced' or 'complained'; both map to
 *    'suppressed'. The precise cause survives on the ledger row's `denyReason`.
 * 4. `DENY_REASONS.frequency_cap` is still unimplemented. Frequency is a
 *    cross-sequence concern — one lead enrolled in three sequences can receive
 *    three emails in an hour and nothing here notices. It needs a shared
 *    per-lead send window, which is a schema decision, not a local one.
 * 5. `JOB_NAMES.send_sequence_step` has no handler, deliberately: a
 *    per-enrollment job would send without the claim that makes sending
 *    exactly-once. `sweep_sequences` is the only entry point.
 * ---------------------------------------------------------------------------
 */

export {
  Sequence,
  sequenceSchema,
  stepSchema,
  MAX_STEPS,
  MAX_STEP_BODY,
  MAX_STEP_SUBJECT,
  type SequenceAttrs,
  type SequenceDocument,
} from './sequence.model';

export {
  SequenceEnrollment,
  enrollmentSchema,
  type SequenceEnrollmentAttrs,
  type SequenceEnrollmentDocument,
} from './enrollment.model';

export {
  SequenceSend,
  sendSchema,
  type SequenceSendAttrs,
  type SequenceSendDocument,
} from './send.model';

export {
  computeNextSendAt,
  createMongoSequenceStore,
  createSequence,
  deleteSequence,
  getSequence,
  isTerminalDenyReason,
  listSequences,
  nextSendAtForStep,
  sequenceStore,
  serializeSequence,
  serializeSequences,
  setEnabled,
  setSequenceStore,
  unenrollReasonForDeny,
  updateSequence,
  validateSteps,
  MS_PER_HOUR,
  type CreateSequenceInput,
  type SequenceListFilter,
  type SequenceListResult,
  type SequenceRecord,
  type SequenceStore,
  type SequenceWritable,
} from './sequence.service';

export {
  createMongoEnrollmentStore,
  defaultEnrollDeps,
  enroll,
  enrollmentStore,
  getEnrollment,
  listEnrollments,
  pause,
  resume,
  sequenceStats,
  serializeEnrollment,
  serializeEnrollments,
  setEnrollmentStore,
  toEnrollmentRecord,
  unenroll,
  unenrollLeadFromAll,
  ENROLL_FAILURE_REASONS,
  type EnrollDeps,
  type EnrollFailureReason,
  type EnrollOptions,
  type EnrollResult,
  type EnrollmentListFilter,
  type EnrollmentListResult,
  type EnrollmentRecord,
  type EnrollmentStore,
  type NewEnrollment,
  type SequenceStats,
} from './enrollment.service';

export {
  ensureSequenceIndexes,
  processDueSteps,
  registerSequenceHandlers,
  MAX_STEP_ATTEMPTS,
  STEP_LEASE_MS,
  type SchedulerOptions,
  type SweepResult,
} from './scheduler';

export * from './sequence.schemas';

/**
 * Routes live at `/sequences` and `/enrollments`, so the orchestrator mounts
 * this at the API root. Mounting is deliberately not done here.
 */
export { createSequenceRouter, sequenceRouter } from './sequence.routes';
