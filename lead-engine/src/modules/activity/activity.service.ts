import { Types } from 'mongoose';
import type { ActivityAction, ActorType } from '../../contracts';
import { logger } from '../../infra/logger';
import {
  LeadActivity,
  purgeActivityForLead,
  type LeadActivityAttrs,
  type LeadActivityDocument,
} from './activity.model';

export type RecordActivityInput = {
  leadId: string | Types.ObjectId;
  action: ActivityAction;
  actorType?: ActorType;
  actorId?: string | null;
  /** Omit and a label for the actor type is stored, never an empty name. */
  actorName?: string | null;
  metadata?: Record<string, unknown>;
  correlationId?: string | null;
};

export type TimelineOptions = {
  page?: number;
  pageSize?: number;
};

export type TimelinePage = {
  items: LeadActivityDocument[];
  total: number;
  page: number;
  pageSize: number;
};

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

/**
 * A readable stand-in when the caller has no name to give. The audit row must
 * still answer "who did this", and "" answers nothing.
 */
const FALLBACK_ACTOR_NAME: Record<ActorType, string> = {
  user: 'Unknown user',
  system: 'System',
  automation: 'Automation',
  sequence: 'Sequence',
  api: 'API client',
};

function toObjectId(leadId: string | Types.ObjectId): Types.ObjectId {
  return typeof leadId === 'string' ? new Types.ObjectId(leadId) : leadId;
}

function normalise(input: RecordActivityInput): LeadActivityAttrs {
  const actorType = input.actorType ?? 'system';
  const actorName = input.actorName?.trim();
  return {
    leadId: toObjectId(input.leadId),
    actorType,
    actorId: input.actorId ?? null,
    actorName: actorName && actorName.length > 0 ? actorName : FALLBACK_ACTOR_NAME[actorType],
    action: input.action,
    metadata: input.metadata ?? {},
    correlationId: input.correlationId ?? null,
    // Set by the schema's timestamps; present here to satisfy the attrs shape.
    createdAt: new Date(),
  };
}

/**
 * Writes one audit entry. Never throws into the caller's path.
 *
 * The audit log is a secondary effect of a user's action, so a failure to write
 * it must not turn a successful status change into a 500. It is logged at
 * `error` with the full context instead — the agency code swallows the same
 * class of failure into a bare console.warn, which means nobody has ever seen
 * one. Returns null when the write failed so a caller that genuinely needs the
 * row (a test, a backfill) can still tell.
 */
export async function record(input: RecordActivityInput): Promise<LeadActivityDocument | null> {
  try {
    return await LeadActivity.create(normalise(input));
  } catch (error) {
    logger.error(
      {
        err: error,
        leadId: String(input.leadId),
        action: input.action,
        actorType: input.actorType ?? 'system',
        actorId: input.actorId ?? null,
        correlationId: input.correlationId ?? null,
      },
      'activity write failed — the audit entry was lost, the request was not',
    );
    return null;
  }
}

/**
 * Batch insert for a single operation that produces several entries (an import,
 * a bulk status change). Same contract as `record`: it does not throw.
 * `ordered: false` so one bad row does not discard the rest of the batch.
 */
export async function recordMany(inputs: RecordActivityInput[]): Promise<number> {
  if (inputs.length === 0) return 0;
  try {
    const written = await LeadActivity.insertMany(inputs.map(normalise), { ordered: false });
    return written.length;
  } catch (error) {
    logger.error(
      { err: error, count: inputs.length, actions: inputs.map((entry) => entry.action) },
      'batch activity write failed — audit entries were lost, the request was not',
    );
    return 0;
  }
}

/** Newest first: the most recent thing that happened to a lead is what is asked for. */
export async function timeline(
  leadId: string | Types.ObjectId,
  options: TimelineOptions = {},
): Promise<TimelinePage> {
  const page = Math.max(1, Math.trunc(options.page ?? 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(options.pageSize ?? DEFAULT_PAGE_SIZE)));
  const filter = { leadId: toObjectId(leadId) };

  const [items, total] = await Promise.all([
    LeadActivity.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .exec(),
    LeadActivity.countDocuments(filter).exec(),
  ]);

  return { items, total, page, pageSize };
}

/** Re-exported so the sanctioned delete path has one import site. */
export async function purgeForLead(leadId: string | Types.ObjectId): Promise<number> {
  const deleted = await purgeActivityForLead(leadId);
  logger.info({ leadId: String(leadId), deleted }, 'purged lead activity');
  return deleted;
}
