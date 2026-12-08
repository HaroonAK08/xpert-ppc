import {
  CONSENT_BASES,
  consentAllows,
  type ConsentBasis,
  type ConsentRecord,
  type DenyReason,
  type Eligibility,
  type EmailPurpose,
  type EmailStatus,
} from '../../contracts';
import { isSuppressed as isSuppressedDefault } from '../suppression';

/**
 * THE SAFETY GATE.
 *
 * Every outbound email in this system passes through this function. Nothing
 * below it decides whether a send is permitted, and nothing above it may skip
 * it. The checks run in a fixed order so that the recorded reason is stable and
 * explanatory: an address that is both unsubscribed and suppressed always
 * reports `unsubscribed`, because that is the fact that matters to the person.
 *
 * Consent is NOT decided here. `consentAllows` in src/contracts/consent.ts is
 * the single decision point; this function only adapts the stored shape to the
 * contract shape and calls it.
 */

/** The subset of a lead the gate needs. Deliberately not `LeadRecord`, so a
 * caller can gate a lead that has not been loaded from the repository. */
export type EligibilityLead = {
  id: string;
  email: string | null | undefined;
  emailStatus: EmailStatus;
  consent?: ConsentLike | null | undefined;
};

/**
 * The lead model types `consent.basis` as a plain `string`, while
 * `ConsentRecord` types it as a `ConsentBasis` whose "never given" value is
 * `'none'`. Nothing stops an arbitrary string being stored, so the value is
 * adapted rather than passed through — see `toConsentRecord`.
 */
export type ConsentLike = {
  marketing?: boolean | null;
  basis?: string | null;
  capturedAt?: Date | string | number | null;
  ip?: string | null;
  source?: string | null;
};

export type EligibilityInput = {
  lead: EligibilityLead | null;
  purpose: EmailPurpose;
  /** True when this exact step has already gone out. Prevents duplicate sends on retry. */
  alreadySent?: boolean | undefined;
  /** False when the lead's sequence enrollment is paused, completed or stopped. */
  enrollmentActive?: boolean | undefined;
  /** False when the sequence itself has been switched off by an operator. */
  sequenceEnabled?: boolean | undefined;
};

export type EligibilityDeps = {
  /** Injected so the gate can be unit-tested without a database. */
  isSuppressed: (email: string) => Promise<boolean>;
};

/**
 * Addresses the system invents when a real one is missing. Mailing them would
 * produce guaranteed bounces, and a bounce rate is a sender-reputation number
 * that cannot be un-spent.
 */
export const PLACEHOLDER_DOMAINS = ['placeholder.local', 'unknown.local', 'example.invalid'] as const;

/**
 * Deliberately not RFC 5322. A full parser accepts quoted local parts and
 * bracketed IP domains that no form will ever legitimately produce, and the goal
 * here is to refuse the garbage that actually arrives — spaces, missing TLDs,
 * stray commas — not to be exhaustively correct.
 */
const EMAIL_PATTERN =
  /^[^\s@,;:<>()[\]\\"]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

const MAX_EMAIL_LENGTH = 254;

const ALLOW: Eligibility = { allowed: true };

function deny(reason: DenyReason): Eligibility {
  return { allowed: false, reason };
}

export function isPlaceholderAddress(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  const domain = email.slice(at + 1).toLowerCase();
  return (PLACEHOLDER_DOMAINS as readonly string[]).includes(domain);
}

export function isValidAddressFormat(email: string): boolean {
  if (email.length > MAX_EMAIL_LENGTH) return false;
  return EMAIL_PATTERN.test(email);
}

function isKnownBasis(value: string): value is ConsentBasis {
  return (CONSENT_BASES as readonly string[]).includes(value);
}

function toDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Adapts the stored consent subdocument to the contract's `ConsentRecord`.
 *
 * The important line is the basis fallback. `consentAllows` refuses the exact
 * literal `'none'` and nothing else, so any other string — the `''` the lead
 * schema defaulted to earlier in this phase, or a typo — would slip through the
 * consent check alongside `marketing: true` and a `capturedAt`. Anything that is
 * not a recognised `ConsentBasis` is treated as no basis at all: an
 * unrecognised value is not evidence of consent.
 */
export function toConsentRecord(consent: ConsentLike | null | undefined): ConsentRecord | undefined {
  if (!consent) return undefined;
  const rawBasis = (consent.basis ?? '').trim();
  return {
    marketing: consent.marketing === true,
    basis: isKnownBasis(rawBasis) ? rawBasis : 'none',
    capturedAt: toDate(consent.capturedAt),
    ip: consent.ip ?? '',
    source: consent.source ?? '',
  };
}

/**
 * Returns `{allowed:true}` or the first reason the send was refused.
 *
 * One database read (the suppression lookup) and otherwise pure, which is what
 * makes exhaustive unit testing of the ordering possible.
 */
export async function checkEligibility(
  input: EligibilityInput,
  deps: EligibilityDeps = { isSuppressed: isSuppressedDefault },
): Promise<Eligibility> {
  const { lead, purpose } = input;

  // 1. No lead at all — an enrollment pointing at a deleted record, usually.
  if (!lead) return deny('lead_missing');

  // 2. No address to send to.
  const email = (lead.email ?? '').trim();
  if (!email) return deny('no_address');

  // 3. A manufactured address. Checked before format because these are
  //    well-formed on purpose, so a format check would wave them through.
  if (isPlaceholderAddress(email)) return deny('placeholder_address');

  // 4. Malformed beyond use.
  if (!isValidAddressFormat(email)) return deny('invalid_address');

  // 5. The deliverability state of the address itself. Checked before the
  //    suppression list because it is the more specific answer: "they
  //    unsubscribed" explains more than "they are on the list".
  if (lead.emailStatus === 'unsubscribed') return deny('unsubscribed');
  if (lead.emailStatus === 'bounced') return deny('bounced');
  if (lead.emailStatus === 'complained') return deny('complained');

  // 6. The cross-lead do-not-contact list. Catches addresses suppressed before
  //    this lead existed, or through a different lead for the same inbox.
  if (await deps.isSuppressed(email)) return deny('suppressed');

  // 7. CONSENT. Transactional always passes — the person asked for it.
  //    Marketing requires a recorded, affirmative basis. The decision belongs to
  //    the contract; this is only the call site.
  if (!consentAllows(toConsentRecord(lead.consent), purpose)) return deny('no_consent');

  // 8. The machinery asking for the send is switched off. These are distinct
  //    facts: one enrollment ending is not the same as the whole sequence being
  //    turned off, and an operator reading "why did this not send" needs to know
  //    which. `sequence_disabled` was added to DENY_REASONS for exactly this.
  if (input.enrollmentActive === false) return deny('enrollment_inactive');
  if (input.sequenceEnabled === false) return deny('sequence_disabled');

  // 9. Already delivered. Last, because it is the only check whose answer is
  //    "this worked already" rather than "this must not happen".
  if (input.alreadySent === true) return deny('already_sent');

  return ALLOW;
}
