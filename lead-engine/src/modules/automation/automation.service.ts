import { Types } from 'mongoose';
import {
  ACTION_TYPES,
  type ActivityAction,
  type AutomationAction,
  type AutomationCondition,
  type AutomationTrigger,
  type DomainEvent,
  type EventName,
  type JobQueue,
  type RunOutcome,
} from '../../contracts';
import { NotFoundError } from '../../core/errors';
import { logger } from '../../infra/logger';
import { createLeadSideEffects } from '../../wiring/lead-side-effects';
import { record } from '../activity';
import { append } from '../event';
import {
  createLeadRepository,
  createLeadService,
  type LeadRecord,
  type LeadSideEffects,
} from '../lead';
import { executeAction, type ActionContext, type ActionLeadService } from './actions';
import { evaluateAll, evaluateCondition } from './conditions';
import { AutomationRule, type AutomationRuleAttrs } from './automation.model';
import { AutomationRun, type AutomationActionRun } from './run.model';

/* ------------------------------------------------------------------ *
 * Shapes
 * ------------------------------------------------------------------ */

/** Plain data. Mongoose stops at this module's boundary, as it does in lead/. */
export type AutomationRuleRecord = {
  id: string;
  name: string;
  description: string;
  trigger: AutomationTrigger;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
  enabled: boolean;
  order: number;
  runOncePerLead: boolean;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type AutomationRunRecord = {
  id: string;
  ruleId: string;
  eventId: string;
  leadId: string | null;
  outcome: RunOutcome;
  actionsRun: AutomationActionRun[];
  durationMs: number;
  error: string | null;
  createdAt: Date;
};

export type CreateRuleInput = {
  name: string;
  description?: string;
  trigger: AutomationTrigger;
  conditions?: AutomationCondition[];
  actions: AutomationAction[];
  enabled?: boolean;
  order?: number;
  runOncePerLead?: boolean;
  createdBy?: string | null;
};

export type UpdateRuleInput = Partial<Omit<CreateRuleInput, 'createdBy'>>;

export type ListRulesFilter = {
  trigger?: AutomationTrigger;
  enabled?: boolean;
  page: number;
  pageSize: number;
};

export type Paged<T> = { items: T[]; total: number; page: number; pageSize: number };

export type RuleRunResult = {
  outcome: RunOutcome;
  runId: string | null;
  actions: AutomationActionRun[];
  error: string | null;
};

export type DryRunResult = {
  ruleId: string;
  leadId: string;
  enabled: boolean;
  matched: boolean;
  conditions: Array<{ field: string; op: string; value: unknown; matched: boolean }>;
  /** What WOULD run. Nothing was executed. */
  wouldRun: AutomationAction[];
};

/* ------------------------------------------------------------------ *
 * Mapping
 * ------------------------------------------------------------------ */

type RuleLean = AutomationRuleAttrs & { _id: Types.ObjectId };

function toRuleRecord(document: RuleLean): AutomationRuleRecord {
  return {
    id: document._id.toString(),
    name: document.name,
    description: document.description ?? '',
    trigger: document.trigger,
    conditions: (document.conditions ?? []).map((condition) => ({
      field: condition.field,
      op: condition.op,
      value: condition.value,
    })),
    // Mixed is untyped on the way out of Mongo. Zod validated the union on the
    // way in; re-validating every read would duplicate that and catch nothing
    // new. `isKnownAction` below still guards the execution path, because a row
    // can also have been written by a migration or by hand.
    actions: (document.actions ?? []) as AutomationAction[],
    enabled: document.enabled ?? true,
    order: document.order ?? 0,
    runOncePerLead: document.runOncePerLead ?? false,
    createdBy: document.createdBy ?? null,
    createdAt: document.createdAt ?? new Date(0),
    updatedAt: document.updatedAt ?? new Date(0),
  };
}

const KNOWN_ACTION_TYPES: ReadonlySet<string> = new Set(ACTION_TYPES);

function isKnownAction(action: unknown): action is AutomationAction {
  return (
    typeof action === 'object' &&
    action !== null &&
    KNOWN_ACTION_TYPES.has(String((action as { type?: unknown }).type))
  );
}

const DUPLICATE_KEY_ERROR = 11000;

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === DUPLICATE_KEY_ERROR;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toObjectId(value: string): Types.ObjectId | null {
  return Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : null;
}

/* ------------------------------------------------------------------ *
 * Dependencies
 * ------------------------------------------------------------------ */

export type AutomationServiceDeps = {
  getLead: (leadId: string) => Promise<LeadRecord | null>;
  /**
   * A lead service bound to the causing event, not a shared singleton.
   *
   * The depth matters: a change an automation makes emits its own domain event,
   * and that event must carry `depth + 1` or the chain never terminates. A rule
   * that sets status on `lead.status_changed` would otherwise re-trigger itself
   * forever, which is exactly the failure MAX_EVENT_DEPTH exists to stop.
   */
  leadServiceFor: (options: { correlationId: string | null; depth: number }) => ActionLeadService;
  enqueue?: JobQueue['enqueue'];
};

/** Lead mutations that also deserve a domain event. Mirrors wiring/lead-side-effects. */
const EVENT_FOR: Partial<Record<ActivityAction, EventName>> = {
  lead_created: 'lead.created',
  lead_updated: 'lead.updated',
  status_changed: 'lead.status_changed',
  qualification_changed: 'lead.qualification_changed',
  owner_assigned: 'lead.owner_assigned',
  tag_added: 'lead.tagged',
  lead_deleted: 'lead.deleted',
};

/**
 * Delegates to the shared seam, which now carries `depth`. Depth is the entire
 * loop guard: an automation-caused change whose event says depth 0 is
 * indistinguishable from a human's, so a self-feeding rule would run forever.
 */
function automationSideEffects(options: { correlationId: string | null; depth: number }): LeadSideEffects {
  return createLeadSideEffects({
    actorType: 'automation',
    actorName: 'Automation',
    correlationId: options.correlationId,
    depth: options.depth,
  });
}

/* ------------------------------------------------------------------ *
 * Service
 * ------------------------------------------------------------------ */

export function createAutomationService(deps: AutomationServiceDeps) {
  async function requireRule(id: string): Promise<AutomationRuleRecord> {
    const objectId = toObjectId(id);
    if (!objectId) throw new NotFoundError('That automation rule does not exist.');
    const found = await AutomationRule.findById(objectId).lean<RuleLean | null>().exec();
    if (!found) throw new NotFoundError('That automation rule does not exist.');
    return toRuleRecord(found);
  }

  /**
   * Writes the run row FIRST so the unique {ruleId, eventId} index claims this
   * (rule, event) pair before a single action runs. A duplicate means another
   * worker — or this one, before a crash — already owns it.
   */
  async function claimRun(
    ruleId: Types.ObjectId,
    eventId: Types.ObjectId,
    leadId: Types.ObjectId | null,
    outcome: RunOutcome,
  ): Promise<Types.ObjectId | null> {
    try {
      const created = await AutomationRun.create({
        ruleId,
        eventId,
        leadId,
        outcome,
        actionsRun: [],
        durationMs: 0,
        error: null,
      });
      return created._id;
    } catch (error) {
      if (isDuplicateKeyError(error)) return null;
      throw error;
    }
  }

  return {
    /* ------------------------------ CRUD ------------------------------ */

    async createRule(input: CreateRuleInput): Promise<AutomationRuleRecord> {
      const created = await AutomationRule.create({
        name: input.name,
        description: input.description ?? '',
        trigger: input.trigger,
        conditions: input.conditions ?? [],
        actions: input.actions,
        enabled: input.enabled ?? true,
        order: input.order ?? 0,
        runOncePerLead: input.runOncePerLead ?? false,
        createdBy: input.createdBy ?? null,
      });
      return toRuleRecord(created.toObject() as RuleLean);
    },

    getRule(id: string): Promise<AutomationRuleRecord> {
      return requireRule(id);
    },

    async updateRule(id: string, patch: UpdateRuleInput): Promise<AutomationRuleRecord> {
      const objectId = toObjectId(id);
      if (!objectId) throw new NotFoundError('That automation rule does not exist.');

      const update: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined) update[key] = value;
      }

      const updated = await AutomationRule.findByIdAndUpdate(
        objectId,
        { $set: update },
        { new: true, runValidators: true },
      )
        .lean<RuleLean | null>()
        .exec();

      if (!updated) throw new NotFoundError('That automation rule does not exist.');
      return toRuleRecord(updated);
    },

    async deleteRule(id: string): Promise<{ id: string; deleted: true }> {
      const objectId = toObjectId(id);
      if (!objectId) throw new NotFoundError('That automation rule does not exist.');
      const result = await AutomationRule.deleteOne({ _id: objectId }).exec();
      if (result.deletedCount !== 1) throw new NotFoundError('That automation rule does not exist.');
      // Run history survives the rule on purpose: it is evidence of what was
      // done to a lead, and deleting a rule does not un-do those actions.
      return { id, deleted: true };
    },

    async listRules(filter: ListRulesFilter): Promise<Paged<AutomationRuleRecord>> {
      const query: Record<string, unknown> = {};
      if (filter.trigger) query.trigger = filter.trigger;
      if (filter.enabled !== undefined) query.enabled = filter.enabled;

      const skip = (filter.page - 1) * filter.pageSize;
      const [items, total] = await Promise.all([
        AutomationRule.find(query)
          .sort({ order: 1, _id: 1 })
          .skip(skip)
          .limit(filter.pageSize)
          .lean<RuleLean[]>()
          .exec(),
        AutomationRule.countDocuments(query).exec(),
      ]);

      return { items: items.map(toRuleRecord), total, page: filter.page, pageSize: filter.pageSize };
    },

    async setEnabled(id: string, enabled: boolean): Promise<AutomationRuleRecord> {
      const objectId = toObjectId(id);
      if (!objectId) throw new NotFoundError('That automation rule does not exist.');
      const updated = await AutomationRule.findByIdAndUpdate(objectId, { $set: { enabled } }, { new: true })
        .lean<RuleLean | null>()
        .exec();
      if (!updated) throw new NotFoundError('That automation rule does not exist.');
      return toRuleRecord(updated);
    },

    async listRuns(
      ruleId: string,
      options: { page: number; pageSize: number },
    ): Promise<Paged<AutomationRunRecord>> {
      const objectId = toObjectId(ruleId);
      if (!objectId) throw new NotFoundError('That automation rule does not exist.');

      const skip = (options.page - 1) * options.pageSize;
      const [items, total] = await Promise.all([
        AutomationRun.find({ ruleId: objectId })
          .sort({ createdAt: -1, _id: -1 })
          .skip(skip)
          .limit(options.pageSize)
          .lean()
          .exec(),
        AutomationRun.countDocuments({ ruleId: objectId }).exec(),
      ]);

      return {
        items: items.map((run) => ({
          id: run._id.toString(),
          ruleId: run.ruleId.toString(),
          eventId: run.eventId.toString(),
          leadId: run.leadId ? run.leadId.toString() : null,
          outcome: run.outcome,
          actionsRun: (run.actionsRun ?? []).map((entry) => ({
            type: entry.type,
            ok: entry.ok,
            error: entry.error ?? null,
          })),
          durationMs: run.durationMs ?? 0,
          error: run.error ?? null,
          createdAt: run.createdAt,
        })),
        total,
        page: options.page,
        pageSize: options.pageSize,
      };
    },

    /* --------------------------- Matching --------------------------- */

    /** Read-through to the lead repository, so callers need one dependency. */
    loadLead(leadId: string): Promise<LeadRecord | null> {
      return deps.getLead(leadId);
    },

    /**
     * Enabled rules for this trigger, in `order`, whose conditions hold for the
     * snapshot. The ordering is load-bearing: a rule that sets status and a
     * rule that reads it must run in a predictable sequence.
     */
    async findMatchingRules(
      trigger: AutomationTrigger,
      leadSnapshot: Record<string, unknown>,
    ): Promise<AutomationRuleRecord[]> {
      const rules = await AutomationRule.find({ trigger, enabled: true })
        .sort({ order: 1, _id: 1 })
        .lean<RuleLean[]>()
        .exec();

      return rules.map(toRuleRecord).filter((rule) => evaluateAll(leadSnapshot, rule.conditions));
    },

    /* ----------------------------- Running ---------------------------- */

    async runRuleForEvent(
      rule: AutomationRuleRecord,
      event: DomainEvent,
      lead: LeadRecord,
    ): Promise<RuleRunResult> {
      const startedAt = Date.now();
      const ruleId = toObjectId(rule.id);
      const eventId = toObjectId(event.id);
      const leadId = toObjectId(lead.id);

      if (!ruleId || !eventId) {
        return { outcome: 'failed', runId: null, actions: [], error: 'Malformed rule or event id.' };
      }

      // `runOncePerLead` is a separate question from event idempotency: it asks
      // "has this rule ever acted on this lead", across different events.
      if (rule.runOncePerLead && leadId) {
        const already = await AutomationRun.exists({
          ruleId,
          leadId,
          outcome: { $in: ['matched', 'failed'] },
        }).exec();
        if (already) {
          await claimRun(ruleId, eventId, leadId, 'skipped');
          return { outcome: 'skipped', runId: null, actions: [], error: null };
        }
      }

      const runId = await claimRun(ruleId, eventId, leadId, 'matched');
      if (!runId) {
        // The unique index refused it: this (rule, event) pair already ran.
        // Returning without executing is the whole point of writing the row
        // before the actions rather than after them.
        logger.debug({ ruleId: rule.id, eventId: event.id }, 'automation run already claimed — skipping');
        return { outcome: 'skipped', runId: null, actions: [], error: null };
      }

      const runnable = rule.actions.filter(isKnownAction);
      const malformed = rule.actions.length - runnable.length;

      const context: ActionContext = {
        leadId: lead.id,
        eventId: event.id,
        correlationId: event.correlationId,
        leadService: deps.leadServiceFor({
          correlationId: event.correlationId,
          depth: event.depth + 1,
        }),
        enqueue: deps.enqueue,
      };

      const results: AutomationActionRun[] = [];
      for (const action of runnable) {
        // `executeAction` never throws, but the loop is still written so one
        // action's outcome cannot end the list — a failed tag must not cost the
        // lead the status change that was supposed to follow it.
        const result = await executeAction(action, context);
        results.push({ type: action.type, ok: result.ok, error: result.error ?? null });
      }

      const failures = results.filter((entry) => !entry.ok).length;
      const outcome: RunOutcome = failures > 0 || malformed > 0 ? 'failed' : 'matched';
      const error =
        malformed > 0
          ? `${malformed} action(s) were not recognised and did not run.`
          : failures > 0
            ? `${failures} of ${results.length} actions failed.`
            : null;

      await AutomationRun.updateOne(
        { _id: runId },
        { $set: { outcome, actionsRun: results, durationMs: Date.now() - startedAt, error } },
      ).exec();

      // Timeline visibility: "this rule fired" belongs in the lead's history,
      // not only in a collection an operator has to know exists.
      await record({
        leadId: lead.id,
        action: 'automation_matched',
        actorType: 'automation',
        actorName: rule.name,
        metadata: {
          ruleId: rule.id,
          eventId: event.id,
          trigger: rule.trigger,
          outcome,
          actions: results,
        },
        correlationId: event.correlationId,
      });

      return { outcome, runId: runId.toString(), actions: results, error };
    },

    /**
     * Evaluates a rule against a real lead and reports what WOULD happen.
     * Executes nothing. Authoring a rule without this means testing it on live
     * leads, which is how an automation ends up emailing a thousand people.
     */
    async dryRun(ruleId: string, leadId: string): Promise<DryRunResult> {
      const rule = await requireRule(ruleId);
      const lead = await deps.getLead(leadId);
      if (!lead) throw new NotFoundError('That lead does not exist.');

      const snapshot = lead as unknown as Record<string, unknown>;
      const conditions = rule.conditions.map((condition) => ({
        field: condition.field,
        op: condition.op as string,
        value: condition.value,
        matched: evaluateCondition(snapshot, condition),
      }));
      const matched = evaluateAll(snapshot, rule.conditions);

      return {
        ruleId: rule.id,
        leadId: lead.id,
        enabled: rule.enabled,
        matched,
        conditions,
        wouldRun: matched ? rule.actions : [],
      };
    },
  };
}

export type AutomationService = ReturnType<typeof createAutomationService>;

/**
 * The production wiring: Mongo-backed leads, automation-attributed side effects
 * and depth propagation. One construction site, so swapping any of it is a
 * single edit.
 */
export function createDefaultAutomationService(enqueue?: JobQueue['enqueue']): AutomationService {
  const repository = createLeadRepository();
  return createAutomationService({
    getLead: (leadId) => repository.findById(leadId),
    leadServiceFor: (options) => createLeadService(repository, automationSideEffects(options)),
    ...(enqueue ? { enqueue } : {}),
  });
}

export { describe as describeError };
