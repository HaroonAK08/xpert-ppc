/**
 * ORCHESTRATOR-OWNED.
 *
 * The distinction that makes the consent rule enforceable rather than advisory:
 * a transactional email answers something the person actually asked for, a
 * marketing email does not. Submitting an audit request is a request for a
 * reply; it is NOT permission to run promotional sequences. So every send
 * declares its purpose, and only 'marketing' requires recorded consent.
 */
export const EMAIL_PURPOSES = ['transactional', 'marketing'] as const;
export type EmailPurpose = (typeof EMAIL_PURPOSES)[number];

/** How consent was obtained. `none` means it was never given — never infer it. */
export const CONSENT_BASES = ['none', 'explicit_checkbox', 'double_opt_in', 'imported', 'contract'] as const;
export type ConsentBasis = (typeof CONSENT_BASES)[number];

export type ConsentRecord = {
  marketing: boolean;
  basis: ConsentBasis;
  /** When consent was given. Null whenever `marketing` is false. */
  capturedAt: Date | null;
  /** Evidence: the IP that submitted the opt-in. */
  ip: string;
  /** Evidence: which form or page carried the checkbox. */
  source: string;
};

/**
 * Frozen, and callers should spread it rather than store the reference: a
 * shared mutable default means one caller's mutation silently rewrites what
 * "no consent" means for everyone else.
 */
export const NO_CONSENT: Readonly<ConsentRecord> = Object.freeze({
  marketing: false,
  basis: 'none',
  capturedAt: null,
  ip: '',
  source: '',
});

/**
 * Single decision point. Marketing requires a recorded, affirmative basis;
 * transactional does not, because the person asked for it.
 */
export function consentAllows(consent: ConsentRecord | undefined, purpose: EmailPurpose): boolean {
  if (purpose === 'transactional') return true;
  if (!consent) return false;
  return consent.marketing === true && consent.basis !== 'none' && consent.capturedAt !== null;
}
