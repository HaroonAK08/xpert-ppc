/**
 * ORCHESTRATOR-OWNED. SMTP ships first because credentials already exist in
 * production; Resend slots in later for bounce and complaint webhooks.
 */

export type OutboundEmail = {
  to: string;
  subject: string;
  /** Plain text. The adapter builds the HTML part and escapes it. */
  body: string;
  /** Required on marketing mail. The safety gate refuses to send without it. */
  unsubscribeUrl?: string;
  replyTo?: string;
  /** Extra headers (e.g. List-Unsubscribe) passed through to the provider. */
  headers?: Record<string, string>;
};

export type SendResult =
  | { sent: true; messageId: string | null; provider: string }
  | { sent: false; reason: string; retryable: boolean; provider: string };

export interface MailProvider {
  readonly name: string;
  /** True when the adapter has everything it needs to actually deliver. */
  isConfigured(): boolean;
  send(email: OutboundEmail): Promise<SendResult>;
}

/**
 * Why a send was refused. Every denial is recorded as activity so "why did this
 * person not get the email" is always answerable.
 */
export const DENY_REASONS = [
  'no_address',
  'placeholder_address',
  'invalid_address',
  'unsubscribed',
  'bounced',
  'complained',
  'suppressed',
  'no_consent',
  'frequency_cap',
  'lead_missing',
  'enrollment_inactive',
  /** The sequence itself was turned off. Distinct from the enrollment ending. */
  'sequence_disabled',
  'already_sent',
] as const;
export type DenyReason = (typeof DENY_REASONS)[number];

export type Eligibility = { allowed: true } | { allowed: false; reason: DenyReason };
