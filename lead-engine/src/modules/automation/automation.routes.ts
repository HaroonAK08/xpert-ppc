import { Router } from 'express';
import { isUser } from '../../contracts';
import { asyncHandler } from '../../http/middleware/error-handler';
import { requireAuth } from '../../http/middleware/authorize';
import { validate } from '../../http/middleware/validate';
import { created, ok, paginate } from '../../http/respond';
import {
  createRuleSchema,
  dryRunSchema,
  listRulesQuerySchema,
  paginationQuerySchema,
  ruleIdParamSchema,
  updateRuleSchema,
  type CreateRuleBody,
  type DryRunBody,
  type ListRulesQuery,
  type PaginationQuery,
  type UpdateRuleBody,
} from './automation.schemas';
import {
  createDefaultAutomationService,
  type AutomationService,
  type ListRulesFilter,
} from './automation.service';

/**
 * Full paths are declared here rather than relying on a mount prefix, so the
 * orchestrator can mount this router anywhere without the URLs shifting.
 *
 * Every route is behind `requireAuth`. An automation rule is a standing
 * instruction to modify leads and send email on its own; anyone who can write
 * one can make the system act, which makes this a more sensitive surface than
 * the lead CRUD it drives.
 */

/** Params are validated before any handler runs, so this is already checked. */
function ruleId(params: Record<string, string | undefined>): string {
  return params.id ?? '';
}

function toListFilter(query: ListRulesQuery): ListRulesFilter {
  const filter: ListRulesFilter = { page: query.page, pageSize: query.pageSize };
  if (query.trigger) filter.trigger = query.trigger;
  if (query.enabled !== undefined) filter.enabled = query.enabled === 'true';
  return filter;
}

export function createAutomationRouter(service: AutomationService): Router {
  const router = Router();

  router.get(
    '/automations',
    requireAuth,
    validate(listRulesQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const query = req.query as unknown as ListRulesQuery;
      const result = await service.listRules(toListFilter(query));
      ok(res, result.items, paginate(result.page, result.pageSize, result.total));
    }),
  );

  router.post(
    '/automations',
    requireAuth,
    validate(createRuleSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as CreateRuleBody;
      const rule = await service.createRule({
        ...body,
        // An API key is not a person, so it leaves no author. Attribution on a
        // standing instruction should name someone who can be asked about it.
        createdBy: isUser(req.auth) ? req.auth.userId : null,
      });
      created(res, rule);
    }),
  );

  router.get(
    '/automations/:id',
    requireAuth,
    validate(ruleIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      ok(res, await service.getRule(ruleId(req.params)));
    }),
  );

  router.patch(
    '/automations/:id',
    requireAuth,
    validate(ruleIdParamSchema, 'params'),
    validate(updateRuleSchema),
    asyncHandler(async (req, res) => {
      ok(res, await service.updateRule(ruleId(req.params), req.body as UpdateRuleBody));
    }),
  );

  router.delete(
    '/automations/:id',
    requireAuth,
    validate(ruleIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      ok(res, await service.deleteRule(ruleId(req.params)));
    }),
  );

  // Enable/disable are their own endpoints rather than a PATCH field: turning a
  // rule off is the emergency control, and it should not require sending the
  // rule body back (and risking overwriting it) to reach it.
  router.post(
    '/automations/:id/enable',
    requireAuth,
    validate(ruleIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      ok(res, await service.setEnabled(ruleId(req.params), true));
    }),
  );

  router.post(
    '/automations/:id/disable',
    requireAuth,
    validate(ruleIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      ok(res, await service.setEnabled(ruleId(req.params), false));
    }),
  );

  /** Evaluates against a real lead and reports what would happen. Changes nothing. */
  router.post(
    '/automations/:id/dry-run',
    requireAuth,
    validate(ruleIdParamSchema, 'params'),
    validate(dryRunSchema),
    asyncHandler(async (req, res) => {
      const { leadId } = req.body as DryRunBody;
      ok(res, await service.dryRun(ruleId(req.params), leadId));
    }),
  );

  router.get(
    '/automations/:id/runs',
    requireAuth,
    validate(ruleIdParamSchema, 'params'),
    validate(paginationQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const query = req.query as unknown as PaginationQuery;
      const result = await service.listRuns(ruleId(req.params), query);
      ok(res, result.items, paginate(result.page, result.pageSize, result.total));
    }),
  );

  return router;
}

/**
 * Default wiring. Exported, NOT mounted — `src/app.ts` is orchestrator-owned
 * and this module does not reach into it.
 */
export function buildAutomationRouter(): Router {
  return createAutomationRouter(createDefaultAutomationService());
}
