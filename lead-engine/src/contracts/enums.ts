/**
 * ORCHESTRATOR-OWNED. Agents import from here and never redeclare these values.
 * The agency backend keeps a second copy of its enums in validation/lead.ts and
 * the two have already drifted apart; this file is the single source.
 */

/** Pipeline progress. Where the lead is in the funnel. */
export const LEAD_STATUSES = [
  'new',
  'contacted',
  'replied',
  'interested',
  'follow_up',
  'converted',
  'not_interested',
  'closed',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/**
 * Whether the lead is legitimate. Deliberately independent of status: a lead can
 * be 'converted' and later found to be spam without rewriting its pipeline history.
 */
export const LEAD_QUALIFICATIONS = ['unreviewed', 'real', 'false_lead', 'spam'] as const;
export type LeadQualification = (typeof LEAD_QUALIFICATIONS)[number];

export const LEAD_SOURCES = ['toolkit', 'website', 'meta_ads', 'manual', 'import', 'api'] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

/** Deliverability state of the lead's address. Gates every outbound email. */
export const EMAIL_STATUSES = ['active', 'unsubscribed', 'bounced', 'complained'] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];

export const SUPPRESSION_REASONS = ['unsubscribe', 'bounce', 'complaint', 'manual'] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

/** Who caused an activity entry. */
export const ACTOR_TYPES = ['user', 'system', 'automation', 'sequence', 'api'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

export const ACTIVITY_ACTIONS = [
  'lead_created',
  'lead_updated',
  'lead_deleted',
  'status_changed',
  'qualification_changed',
  'owner_assigned',
  'note_added',
  'tag_added',
  'tag_removed',
  'follow_up_set',
  'follow_up_cleared',
  'automation_matched',
  'automation_action',
  'automation_skipped',
  'sequence_enrolled',
  'sequence_unenrolled',
  'sequence_step_sent',
  'email_sent',
  'email_suppressed',
  'email_failed',
  'unsubscribed',
  'imported',
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

/**
 * A job either retries (back to `pending`) or exhausts its attempts (`dead`).
 * There is deliberately no `failed`: it would be a status no adapter ever
 * writes, and `stats()` would report a bucket that can never fill.
 */
export const JOB_STATUSES = ['pending', 'processing', 'completed', 'dead'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const ENROLLMENT_STATUSES = ['active', 'paused', 'completed', 'stopped'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];
