import type {
  ActorType,
  DenyReason,
  EmailPurpose,
  MailProvider,
  OutboundEmail,
} from '../../contracts';
import { logger } from '../../infra/logger';
import { getMailProvider, renderEmail } from '../../infra/mail';
import { record } from '../activity';
import { checkEligibility, type EligibilityDeps, type EligibilityLead } from './eligibility';
import { buildUnsubscribeUrl } from './unsubscribe';

/**
 * The only sanctioned way to email a lead.
 *
 * It runs the eligibility gate FIRST and records the outcome either way. The
 * recording is not a nicety: "why did this person not get the email" has to be
 * answerable from the lead's own timeline months later, without reading logs
 * that have long since rotated. A denial that leaves no trace is a bug report
 * nobody can ever close.
 */

export type SendContext = {
  actorType?: ActorType | undefined;
  actorName?: string | undefined;
  actorId?: string | null | undefined;
  /** The request or job id that caused this send, so an effect traces to its cause. */
  correlationId?: string | null | undefined;
  /** Merged into the activity metadata — a sequence id, a step index. */
  metadata?: Record<string, unknown> | undefined;
  replyTo?: string | undefined;
  footerNote?: string | undefined;

  /* Gate inputs the caller knows and the gate cannot discover for itself. */
  alreadySent?: boolean | undefined;
  enrollmentActive?: boolean | undefined;
  sequenceEnabled?: boolean | undefined;

  /** Wiring and test seam. Defaults to the configured provider. */
  provider?: MailProvider | undefined;
  /** Wiring and test seam for the gate's one database read. */
  eligibilityDeps?: EligibilityDeps | undefined;
};

export type SendToLeadInput = {
  lead: EligibilityLead | null;
  subject: string;
  /** Plain text. The HTML part is derived and escaped by the renderer. */
  body: string;
  purpose: EmailPurpose;
  /** Optional override. Marketing mail gets a signed link automatically if omitted. */
  unsubscribeUrl?: string | undefined;
  context?: SendContext | undefined;
};

export type SendToLeadResult =
  | { status: 'denied'; reason: DenyReason }
  | { status: 'sent'; messageId: string | null; provider: string }
  | { status: 'failed'; reason: string; retryable: boolean; provider: string };

function activityActor(context: SendContext | undefined): {
  actorType: ActorType;
  actorName: string;
  actorId: string | null;
  correlationId: string | null;
} {
  return {
    actorType: context?.actorType ?? 'system',
    actorName: context?.actorName ?? 'Mailer',
    actorId: context?.actorId ?? null,
    correlationId: context?.correlationId ?? null,
  };
}

export async function sendToLead(input: SendToLeadInput): Promise<SendToLeadResult> {
  const { lead, purpose, subject, body, context } = input;
  const actor = activityActor(context);
  const baseMetadata = { ...(context?.metadata ?? {}), purpose, subject };

  /* 1. The gate. Always first, no exceptions, no fast paths around it. */
  const eligibility = await checkEligibility(
    {
      lead,
      purpose,
      alreadySent: context?.alreadySent,
      enrollmentActive: context?.enrollmentActive,
      sequenceEnabled: context?.sequenceEnabled,
    },
    context?.eligibilityDeps,
  );

  if (!eligibility.allowed) {
    if (lead) {
      await record({
        leadId: lead.id,
        action: 'email_suppressed',
        ...actor,
        metadata: { ...baseMetadata, reason: eligibility.reason },
      });
    } else {
      // Nothing to attach the entry to. Logged instead so the denial is not
      // completely invisible.
      logger.warn({ reason: eligibility.reason, purpose, subject }, 'send denied: no lead to record against');
    }
    logger.info({ leadId: lead?.id ?? null, reason: eligibility.reason, purpose }, 'send denied by gate');
    return { status: 'denied', reason: eligibility.reason };
  }

  // Narrowing: the gate returns `lead_missing` for a null lead, so reaching here
  // means it is present. Asserted rather than assumed.
  if (!lead) {
    throw new Error('Eligibility allowed a send with no lead — the gate is broken.');
  }

  const provider = context?.provider ?? getMailProvider();

  /* 2. Marketing always carries an unsubscribe link. If the caller did not
   *    supply one, it is derived from the lead id, so there is no code path in
   *    which marketing mail goes out without one. */
  const unsubscribeUrl =
    input.unsubscribeUrl ?? (purpose === 'marketing' ? buildUnsubscribeUrl(lead.id) : undefined);

  const to = (lead.email ?? '').trim();

  try {
    /* 3. Render. Pure, so rendering here (to enforce the marketing invariant
     *    before anything leaves the process) and again inside the adapter (to
     *    build the MIME parts) produces identical output. */
    const rendered = renderEmail({
      subject,
      body,
      unsubscribeUrl,
      purpose,
      footerNote: context?.footerNote,
    });

    const outbound: OutboundEmail = {
      to,
      subject: rendered.subject,
      body,
      ...(unsubscribeUrl ? { unsubscribeUrl } : {}),
      ...(context?.replyTo ? { replyTo: context.replyTo } : {}),
    };

    /* 4. Send. */
    const result = await provider.send(outbound);

    if (result.sent) {
      await record({
        leadId: lead.id,
        action: 'email_sent',
        ...actor,
        metadata: {
          ...baseMetadata,
          provider: result.provider,
          messageId: result.messageId,
          hasUnsubscribe: rendered.listUnsubscribe !== null,
        },
      });
      return { status: 'sent', messageId: result.messageId, provider: result.provider };
    }

    await record({
      leadId: lead.id,
      action: 'email_failed',
      ...actor,
      metadata: {
        ...baseMetadata,
        provider: result.provider,
        reason: result.reason,
        retryable: result.retryable,
      },
    });
    return { status: 'failed', reason: result.reason, retryable: result.retryable, provider: result.provider };
  } catch (error) {
    /* A throwing adapter breaks its own contract, and a template error is a
     * programming mistake. Neither may take down the caller's request, and both
     * must still appear on the timeline. Not retryable: re-running the same
     * broken input produces the same exception. */
    const reason = error instanceof Error ? error.message : 'Unexpected mailer failure.';
    logger.error({ err: error, leadId: lead.id, purpose }, 'mailer threw while sending');

    await record({
      leadId: lead.id,
      action: 'email_failed',
      ...actor,
      metadata: { ...baseMetadata, provider: provider.name, reason, retryable: false, threw: true },
    });
    return { status: 'failed', reason, retryable: false, provider: provider.name };
  }
}
