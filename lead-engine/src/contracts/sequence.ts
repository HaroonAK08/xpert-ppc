/** ORCHESTRATOR-OWNED. Sequence vocabulary shared by the engine and its tests. */

export const SEND_STATUSES = ['claimed', 'sent', 'failed', 'skipped'] as const;
export type SendStatus = (typeof SEND_STATUSES)[number];

export const UNENROLL_REASONS = [
  'manual', 'unsubscribed', 'suppressed', 'completed', 'sequence_disabled',
  'lead_deleted', 'consent_revoked', 'replied',
] as const;
export type UnenrollReason = (typeof UNENROLL_REASONS)[number];

export type SequenceStep = {
  /** Hours after the PREVIOUS step (or enrollment, for step 0). */
  delayHours: number;
  subject: string;
  body: string;
};
