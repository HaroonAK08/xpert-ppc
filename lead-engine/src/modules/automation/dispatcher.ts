import {
  AUTOMATION_TRIGGERS,
  MAX_EVENT_DEPTH,
  backoffMs,
  type AutomationTrigger,
  type JobQueue,
} from '../../contracts';
import { logger } from '../../infra/logger';
import { claimBatch, markDone, markFailed, type ClaimedEvent } from '../event';
import {
  createDefaultAutomationService,
  type AutomationService,
} from './automation.service';

/**
 * The outbox consumer: the bridge between "something happened to a lead" and
 * "the rules that care about it ran".
 *
 * It claims events rather than reading them, so several workers (or the API
 * process and a worker at once) can run this concurrently without dispatching
 * the same event twice. Even if they did, the unique {ruleId, eventId} index on
 * AutomationRun would stop the actions from running twice — two independent
 * guards, because this is the path that sends email.
 */

export type DispatchSummary = {
  claimed: number;
  dispatched: number;
  failed: number;
};

const DEFAULT_BATCH_SIZE = 25;

const TRIGGERS: ReadonlySet<string> = new Set(AUTOMATION_TRIGGERS);

function isTrigger(name: string): name is AutomationTrigger {
  return TRIGGERS.has(name);
}

/** Every automation trigger's payload carries a leadId; read it defensively. */
function leadIdOf(event: ClaimedEvent): string | null {
  const payload = event.payload as { leadId?: unknown } | null | undefined;
  const leadId = payload?.leadId;
  return typeof leadId === 'string' && leadId.length > 0 ? leadId : null;
}

let cachedService: AutomationService | null = null;

function defaultService(): AutomationService {
  cachedService ??= createDefaultAutomationService();
  return cachedService;
}

/**
 * Runs every matching rule for one claimed event. Throws on an unexpected
 * failure so the caller can schedule a retry; an individual rule failing is NOT
 * unexpected and is recorded in that rule's run row instead.
 */
async function dispatchOne(event: ClaimedEvent, service: AutomationService): Promise<void> {
  // Loop protection. Checked here rather than only in `append` because the
  // dispatcher is the thing that closes the cycle: a rule that reacts to the
  // event its own action produced is the failure mode, and this is where the
  // chain is cut. `append` refuses anything deeper, so an event sitting exactly
  // at the limit is the last one that could have been written.
  if (event.depth >= MAX_EVENT_DEPTH) {
    logger.warn(
      { eventId: event.id, event: event.name, depth: event.depth, maxDepth: MAX_EVENT_DEPTH },
      'event not dispatched: chain depth reached the limit — an automation is probably feeding itself',
    );
    await markDone(event.id);
    return;
  }

  if (!isTrigger(event.name)) {
    // A real event, just not one any rule can subscribe to. Done, not failed.
    await markDone(event.id);
    return;
  }

  const leadId = leadIdOf(event);
  if (!leadId) {
    logger.warn({ eventId: event.id, event: event.name }, 'event has no leadId — nothing to run rules against');
    await markDone(event.id);
    return;
  }

  const lead = await service.loadLead(leadId);
  if (!lead) {
    // The lead was deleted between the event and this dispatch. Retrying will
    // never find it, so the row is finished rather than retried to exhaustion.
    logger.info({ eventId: event.id, leadId }, 'skipping dispatch: the lead no longer exists');
    await markDone(event.id);
    return;
  }

  const snapshot = lead as unknown as Record<string, unknown>;
  const rules = await service.findMatchingRules(event.name, snapshot);

  for (const rule of rules) {
    // A rule that blows up must not stop the rules queued behind it, and must
    // not make the whole event retry — re-running the batch would re-run the
    // rules that already succeeded. The run row records the failure.
    try {
      const result = await service.runRuleForEvent(rule, event, lead);
      logger.debug(
        { eventId: event.id, ruleId: rule.id, outcome: result.outcome },
        'automation rule evaluated',
      );
    } catch (error) {
      logger.error({ err: error, eventId: event.id, ruleId: rule.id }, 'automation rule failed to run');
    }
  }

  await markDone(event.id);
}

/**
 * Claims up to `limit` pending events and dispatches each one.
 *
 * Returns counts rather than throwing: this is called on a timer, and a single
 * poisonous event must not stop the rest of the batch from draining.
 */
export async function dispatchPendingEvents(
  limit: number = DEFAULT_BATCH_SIZE,
  service: AutomationService = defaultService(),
): Promise<DispatchSummary> {
  const events = await claimBatch(limit);
  const summary: DispatchSummary = { claimed: events.length, dispatched: 0, failed: 0 };

  for (const event of events) {
    try {
      await dispatchOne(event, service);
      summary.dispatched += 1;
    } catch (error) {
      summary.failed += 1;
      // `attempts` is the count BEFORE this failure; markFailed increments it.
      await markFailed(event.id, error, new Date(Date.now() + backoffMs(event.attempts + 1)));
      logger.error({ err: error, eventId: event.id, event: event.name }, 'event dispatch failed');
    }
  }

  return summary;
}

/**
 * The worker's entry point into this module.
 *
 * `dispatch_event` carries an eventId, but this handler drains the pending
 * batch instead of fetching that one row. The outbox has no atomic claim-by-id,
 * so reading a single row by id would let two workers dispatch it at the same
 * moment; `claimBatch` is the operation that cannot be split. The job is
 * therefore a NUDGE — "there is work" — and the claim decides what runs. The id
 * is logged so a specific event can still be traced to the tick that moved it.
 *
 * `run_automation` is intentionally not registered: nothing enqueues it yet,
 * and a handler for a job that is never produced is untested code pretending to
 * be a feature. The orchestrator adds it when per-rule fan-out is needed.
 */
export function registerAutomationHandlers(queue: JobQueue): void {
  queue.process('dispatch_event', async (job) => {
    const summary = await dispatchPendingEvents();
    logger.debug({ jobId: job.id, nudgedBy: job.payload.eventId, ...summary }, 'dispatch_event tick');
  });
}
