import type { ActivityAction, EventName } from '../contracts';
import { append } from '../modules/event';
import { record } from '../modules/activity';
import type { LeadSideEffects } from '../modules/lead';
import { logger } from '../infra/logger';

/**
 * The join between the three Phase 1 modules. The lead service knows nothing
 * about activity or events; this is the only place that knows all three, which
 * is what keeps them independently testable.
 */

/** Lead mutations that also deserve a domain event. */
const EVENT_FOR: Partial<Record<ActivityAction, EventName>> = {
  lead_created: 'lead.created',
  lead_updated: 'lead.updated',
  status_changed: 'lead.status_changed',
  qualification_changed: 'lead.qualification_changed',
  owner_assigned: 'lead.owner_assigned',
  tag_added: 'lead.tagged',
  lead_deleted: 'lead.deleted',
};

export type SideEffectContext = {
  actorType?: 'user' | 'system' | 'automation' | 'sequence' | 'api';
  actorId?: string | null;
  actorName?: string;
  correlationId?: string | null;
  /**
   * Depth of the event chain that caused this change. A change made BY an
   * automation must carry its causing event's depth + 1, otherwise every
   * automation-caused event re-enters at 0 and MAX_EVENT_DEPTH never trips —
   * a rule reacting to its own output would run forever.
   */
  depth?: number;
};

export function createLeadSideEffects(context: SideEffectContext = {}): LeadSideEffects {
  return {
    async onChange(change) {
      const action = change.type as ActivityAction;

      // Both writes are best-effort by design: the lead mutation is already
      // committed, and failing here would turn a successful write into a 500
      // whose retry creates a duplicate lead. Failures are logged loudly rather
      // than swallowed, so they are visible in the logs.
      await record({
        leadId: change.leadId,
        action,
        actorType: context.actorType ?? 'system',
        actorId: context.actorId ?? null,
        actorName: context.actorName ?? 'System',
        metadata: change.detail,
        correlationId: context.correlationId ?? null,
      });

      const eventName = EVENT_FOR[action];
      if (!eventName) return;

      try {
        // Payload shapes are enforced per-event at the contract level; the
        // detail bag is assembled by the lead service from the same literals.
        const payload = { leadId: change.leadId, ...change.detail } as never;
        await append(eventName, payload, {
          correlationId: context.correlationId ?? null,
          depth: context.depth ?? 0,
        });
      } catch (error) {
        logger.error({ err: error, action, leadId: change.leadId }, 'failed to append domain event');
      }
    },
  };
}
