/**
 * The sending foundation. Sequences are built on top of this, not inside it.
 *
 * The rule the whole module exists to enforce: nothing sends an email except
 * `sendToLead`, and `sendToLead` sends nothing that `checkEligibility` has not
 * allowed.
 *
 * ---------------------------------------------------------------------------
 * CONTRACT GAPS observed while building (orchestrator decisions, not mine):
 *
 * 1. `LeadRecord['consent'].basis` is typed `string`, not `ConsentBasis`, so any
 *    string can be stored. `consentAllows` rejects only the exact literal
 *    `'none'`, which means an unrecognised basis — or the empty string that the
 *    lead schema defaulted to before it was changed to `'none'` mid-phase, and
 *    which therefore still sits on any row written earlier — would pass the
 *    consent check alongside `marketing: true` and a `capturedAt`.
 *    `eligibility.ts#toConsentRecord` maps anything outside `CONSENT_BASES` to
 *    `'none'` at the boundary. The durable fix is to type the schema field with
 *    `enum: CONSENT_BASES`, so the database refuses the value rather than the
 *    gate having to.
 *
 * 2. RESOLVED during this phase by the lead module: `consent.source` is now
 *    stored and `basis` now defaults to `'none'`. The adapter in (1) stays, both
 *    for rows written before that change and because the field is still untyped.
 *
 * 3. `OutboundEmail` has no `headers` field, so `List-Unsubscribe` cannot be
 *    passed from the gate to an adapter. Each adapter derives it from
 *    `unsubscribeUrl` instead. If a future adapter needs other headers (a
 *    provider tag, a campaign id), `OutboundEmail` will need one.
 *
 * 4. `DENY_REASONS` has no value for "the sequence itself is switched off".
 *    `sequenceEnabled: false` is reported as `enrollment_inactive`, which fails
 *    closed but reads slightly wrong on a timeline. A `sequence_disabled` reason
 *    would be clearer.
 *
 * 5. `DENY_REASONS` includes `frequency_cap`, which this phase does not
 *    implement — frequency is a sequence-level concern and belongs to the agent
 *    building on top of this.
 * ---------------------------------------------------------------------------
 */

export {
  checkEligibility,
  isPlaceholderAddress,
  isValidAddressFormat,
  PLACEHOLDER_DOMAINS,
  toConsentRecord,
  type ConsentLike,
  type EligibilityDeps,
  type EligibilityInput,
  type EligibilityLead,
} from './eligibility';

export {
  sendToLead,
  type SendContext,
  type SendToLeadInput,
  type SendToLeadResult,
} from './mailer';

export {
  applyUnsubscribe,
  buildUnsubscribeUrl,
  signUnsubscribeToken,
  unsubscribeRouter,
  verifyUnsubscribeToken,
  type UnsubscribeOutcome,
} from './unsubscribe';
