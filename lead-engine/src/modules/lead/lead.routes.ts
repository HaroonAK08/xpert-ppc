import { Router } from 'express';
import { asyncHandler } from '../../http/middleware/error-handler';
import { validate } from '../../http/middleware/validate';
import { ok, created, paginate } from '../../http/respond';
import { createLeadRepository, type LeadListFilter } from './lead.repository';
import {
  assignOwnerSchema,
  changeQualificationSchema,
  changeStatusSchema,
  createLeadSchema,
  leadIdParamSchema,
  listLeadsQuerySchema,
  updateLeadSchema,
  type CreateLeadBody,
  type ListLeadsQuery,
  type UpdateLeadBody,
} from './lead.schemas';
import { serializeLead, serializeLeads } from './lead.serialize';
import { createLeadService, type LeadService, type LeadSideEffects } from './lead.service';

/** Params are validated before any handler runs, so the cast is already checked. */
function leadId(params: Record<string, string | undefined>): string {
  return params.id ?? '';
}

function toListFilter(query: ListLeadsQuery): LeadListFilter {
  const filter: LeadListFilter = { page: query.page, pageSize: query.pageSize };
  if (query.status) filter.status = query.status;
  if (query.qualification) filter.qualification = query.qualification;
  if (query.source) filter.source = query.source;
  if (query.tag) filter.tag = query.tag;
  if (query.search) filter.search = query.search;
  if (query.ownerId) filter.ownerId = query.ownerId === 'unassigned' ? null : query.ownerId;
  return filter;
}

export function createLeadRouter(service: LeadService): Router {
  const router = Router();

  router.post(
    '/leads',
    validate(createLeadSchema),
    asyncHandler(async (req, res) => {
      const lead = await service.createLead(req.body as CreateLeadBody);
      created(res, serializeLead(lead));
    }),
  );

  router.get(
    '/leads',
    validate(listLeadsQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const query = req.query as unknown as ListLeadsQuery;
      const result = await service.listLeads(toListFilter(query));
      ok(res, serializeLeads(result.items), paginate(result.page, result.pageSize, result.total));
    }),
  );

  router.get(
    '/leads/:id',
    validate(leadIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const lead = await service.getLead(leadId(req.params));
      ok(res, serializeLead(lead));
    }),
  );

  router.patch(
    '/leads/:id',
    validate(leadIdParamSchema, 'params'),
    validate(updateLeadSchema),
    asyncHandler(async (req, res) => {
      const result = await service.updateLead(leadId(req.params), req.body as UpdateLeadBody);
      ok(res, serializeLead(result.lead), { changed: result.changed });
    }),
  );

  router.post(
    '/leads/:id/status',
    validate(leadIdParamSchema, 'params'),
    validate(changeStatusSchema),
    asyncHandler(async (req, res) => {
      const { status } = req.body as { status: Parameters<LeadService['changeStatus']>[1] };
      const result = await service.changeStatus(leadId(req.params), status);
      ok(res, serializeLead(result.lead), { from: result.from, to: result.to, changed: result.changed });
    }),
  );

  router.post(
    '/leads/:id/qualification',
    validate(leadIdParamSchema, 'params'),
    validate(changeQualificationSchema),
    asyncHandler(async (req, res) => {
      const { qualification } = req.body as {
        qualification: Parameters<LeadService['changeQualification']>[1];
      };
      const result = await service.changeQualification(leadId(req.params), qualification);
      ok(res, serializeLead(result.lead), { from: result.from, to: result.to, changed: result.changed });
    }),
  );

  router.post(
    '/leads/:id/owner',
    validate(leadIdParamSchema, 'params'),
    validate(assignOwnerSchema),
    asyncHandler(async (req, res) => {
      const { ownerId } = req.body as { ownerId: string | null };
      const result = await service.assignOwner(leadId(req.params), ownerId);
      ok(res, serializeLead(result.lead), {
        previousOwnerId: result.previousOwnerId,
        ownerId: result.ownerId,
        changed: result.changed,
      });
    }),
  );

  router.delete(
    '/leads/:id',
    validate(leadIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const result = await service.deleteLead(leadId(req.params));
      ok(res, result);
    }),
  );

  return router;
}

/**
 * Default wiring for the application. `sideEffects` is left empty here; the
 * orchestrator passes the real activity logger in when it mounts the router.
 */
export function buildLeadRouter(sideEffects: LeadSideEffects = {}): Router {
  return createLeadRouter(createLeadService(createLeadRepository(), sideEffects));
}

export const leadRouter: Router = buildLeadRouter();
