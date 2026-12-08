import type { LeadActivityDocument } from './activity.model';
import type { ActivityAction, ActorType } from '../../contracts';

export type SerializedActivity = {
  id: string;
  leadId: string;
  action: ActivityAction;
  actor: { type: ActorType; id: string | null; name: string };
  metadata: Record<string, unknown>;
  correlationId: string | null;
  createdAt: string;
};

/**
 * The wire shape. The actor is nested rather than three flat `actor*` fields so
 * a client renders "who" without reassembling it, and `_id`/`__v` never leak.
 */
export function serializeActivity(activity: LeadActivityDocument): SerializedActivity {
  return {
    id: activity._id.toString(),
    leadId: activity.leadId.toString(),
    action: activity.action,
    actor: {
      type: activity.actorType,
      id: activity.actorId ?? null,
      name: activity.actorName,
    },
    metadata: activity.metadata ?? {},
    correlationId: activity.correlationId ?? null,
    createdAt: activity.createdAt.toISOString(),
  };
}

export function serializeActivities(items: LeadActivityDocument[]): SerializedActivity[] {
  return items.map(serializeActivity);
}
