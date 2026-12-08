import {
  LEAD_QUALIFICATIONS,
  LEAD_STATUSES,
  type AutomationAction,
  type JobQueue,
  type LeadQualification,
  type LeadStatus,
} from '../../contracts';
import { record } from '../activity';
import { createLeadRepository } from '../lead';
import { sendToLead } from '../mail';
import { enroll } from '../sequence';

/**
 * The action executor.
 *
 * Every action is a single, auditable effect on one lead. Mutations go through
 * the lead SERVICE, never the model, so the activity row and the domain event
 * that belong with the change still happen — an automation that writes straight
 * to the collection produces a lead whose history has a hole in it.
 */

export type ActionResult = { ok: boolean; error?: string };

/**
 * The slice of the lead service an action needs. Structural rather than
 * `Pick<LeadService, ...>` so a unit test can pass four stub functions instead
 * of reconstructing the service's full return shapes. The real `LeadService`
 * satisfies it.
 */
export type ActionLeadService = {
  changeStatus(id: string, status: LeadStatus): Promise<unknown>;
  changeQualification(id: string, qualification: LeadQualification): Promise<unknown>;
  assignOwner(id: string, ownerId: string | null): Promise<unknown>;
  addTag(id: string, tag: string): Promise<unknown>;
};

export type ActionContext = {
  leadId: string;
  /** The outbox row that caused this. Recorded on every activity for tracing. */
  eventId: string;
  correlationId: string | null;
  leadService: ActionLeadService;
  /**
   * The job queue, for actions that schedule work rather than doing it inline.
   * Nothing enqueues today; it is here so the sequence and mail seams below can
   * be wired without changing this signature.
   */
  enqueue?: JobQueue['enqueue'];
  /**
   * Injectable so the action unit tests run with no database. Defaults to the
   * real activity recorder.
   */
  recordActivity?: typeof record;
  /**
   * The sequence and mail seams, injectable for the same reason: an action unit
   * test must not need a database or a mail provider to assert that the right
   * call was made with the right arguments.
   */
  enrollInSequenceFn?: typeof enroll;
  sendToLeadFn?: typeof sendToLead;
  findLeadFn?: (leadId: string) => Promise<Parameters<typeof sendToLead>[0]['lead']>;
};

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function recorder(ctx: ActionContext): typeof record {
  return ctx.recordActivity ?? record;
}

/* ------------------------------------------------------------------ *
 * Seams — modules that do not exist yet
 * ------------------------------------------------------------------ */

/**
 * SEAM: the sequence module is not built yet.
 *
 * Enrolment is recorded as an intent in the audit log so the rule's effect is
 * visible and attributable the moment it fires, and the body of this function
 * is the single place the orchestrator replaces when `modules/sequence` lands.
 * It must stay the only thing `enroll_in_sequence` calls.
 *
 * Deliberately does NOT enqueue `send_sequence_step`: that job's payload needs
 * an `enrollmentId`, which only the sequence module can mint. Inventing one
 * here would produce jobs that can never be handled.
 */
export async function enrollInSequence(
  sequenceId: string,
  leadId: string,
  ctx: ActionContext,
): Promise<ActionResult> {
  // Wired by the orchestrator to the real enrollment service. `enroll` runs the
  // eligibility gate itself and writes its own `sequence_enrolled` activity, so
  // this records only the automation's decision, not a duplicate enrolment row.
  const enrollFn = ctx.enrollInSequenceFn ?? enroll;
  const result = await enrollFn(sequenceId, leadId);

  if (!result.ok) {
    await recorder(ctx)({
      leadId,
      action: 'automation_skipped',
      actorType: 'automation',
      actorName: 'Automation',
      metadata: { intent: 'enroll_in_sequence', sequenceId, eventId: ctx.eventId, reason: result.reason },
      correlationId: ctx.correlationId,
    });
    // A refusal is an outcome, not a failure: a lead with no marketing consent
    // SHOULD be refused, and failing the rule would retry it forever.
    return { ok: true };
  }

  return { ok: true };
}

/**
 * SEAM: the mail module is being written concurrently and is not imported here.
 *
 * Records the intent to send, including the purpose, and returns ok. The
 * orchestrator replaces the body with the real mailer call.
 *
 * The activity action is `automation_action`, NOT `email_sent`. `email_sent` is
 * a deliverability claim: it is what the mail module writes once a provider has
 * accepted the message, and it feeds email reporting. Writing it here would put
 * a row in the timeline saying an email was delivered when nothing was sent,
 * and would double-count once the seam is wired. The metadata carries
 * `intent: 'send_email'` so these rows are trivially found and reconciled.
 *
 * `purpose` is carried through untouched: the eligibility gate at send time is
 * the only thing allowed to decide whether a marketing message may go out, and
 * it cannot decide without knowing what kind of message this is.
 */
export async function sendAutomationEmail(
  input: { subject: string; body: string; purpose: 'transactional' | 'marketing' },
  leadId: string,
  ctx: ActionContext,
): Promise<ActionResult> {
  // Wired by the orchestrator to the real mailer. `sendToLead` runs the
  // eligibility gate and records `email_sent` / `email_suppressed` / `email_failed`
  // itself, so nothing is recorded here that would double-count.
  const findLead = ctx.findLeadFn ?? ((id: string) => createLeadRepository().findById(id));
  const send = ctx.sendToLeadFn ?? sendToLead;
  const lead = await findLead(leadId);

  const result = await send({
    lead,
    subject: input.subject,
    body: input.body,
    purpose: input.purpose,
    context: {
      actorType: 'automation',
      actorName: 'Automation',
      correlationId: ctx.correlationId,
      metadata: { eventId: ctx.eventId, via: 'automation' },
    },
  });

  // A denial is the gate working as intended — the rule succeeded in asking.
  // Only a provider failure is worth retrying.
  if (result.status === 'failed' && result.retryable) {
    return { ok: false, error: `Mail provider failed: ${result.reason}` };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ *
 * Executor
 * ------------------------------------------------------------------ */

function isLeadStatus(value: string): value is LeadStatus {
  return (LEAD_STATUSES as readonly string[]).includes(value);
}

function isLeadQualification(value: string): value is LeadQualification {
  return (LEAD_QUALIFICATIONS as readonly string[]).includes(value);
}

/**
 * Runs one action and reports what happened. Never throws: the caller is
 * executing a list, and one bad action must not cost the lead the rest of them.
 * Errors come back as data so the run history can record exactly which action
 * failed and why.
 */
export async function executeAction(action: AutomationAction, ctx: ActionContext): Promise<ActionResult> {
  try {
    switch (action.type) {
      case 'set_status': {
        // The action's `status` is a plain string in the contract; a rule
        // authored before an enum value was removed would otherwise reach the
        // lead service and throw a cast error from mongoose.
        if (!isLeadStatus(action.status)) {
          return { ok: false, error: `'${action.status}' is not a lead status.` };
        }
        await ctx.leadService.changeStatus(ctx.leadId, action.status);
        return { ok: true };
      }

      case 'set_qualification': {
        if (!isLeadQualification(action.qualification)) {
          return { ok: false, error: `'${action.qualification}' is not a lead qualification.` };
        }
        await ctx.leadService.changeQualification(ctx.leadId, action.qualification);
        return { ok: true };
      }

      case 'assign_owner': {
        await ctx.leadService.assignOwner(ctx.leadId, action.ownerId);
        return { ok: true };
      }

      case 'add_tag': {
        await ctx.leadService.addTag(ctx.leadId, action.tag);
        return { ok: true };
      }

      case 'add_note': {
        const written = await recorder(ctx)({
          leadId: ctx.leadId,
          action: 'note_added',
          actorType: 'automation',
          actorName: 'Automation',
          metadata: { text: action.text, eventId: ctx.eventId },
          correlationId: ctx.correlationId,
        });
        return written ? { ok: true } : { ok: false, error: 'Could not record the note.' };
      }

      case 'enroll_in_sequence':
        return await enrollInSequence(action.sequenceId, ctx.leadId, ctx);

      case 'send_email':
        return await sendAutomationEmail(
          { subject: action.subject, body: action.body, purpose: action.purpose },
          ctx.leadId,
          ctx,
        );

      default: {
        // Exhaustiveness: adding an ACTION_TYPE without handling it here is a
        // compile error, not a silent no-op at 3am.
        const unreachable: never = action;
        return { ok: false, error: `Unsupported action: ${JSON.stringify(unreachable)}` };
      }
    }
  } catch (error) {
    return { ok: false, error: describe(error) };
  }
}
