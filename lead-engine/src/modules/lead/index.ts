export { Lead, normalizeEmail, normalizeEmailForDedupe, normalizePhone } from './lead.model';
export type { LeadAttributes, LeadDocument } from './lead.model';

export { createLeadRepository } from './lead.repository';
export type {
  LeadCreateAttributes,
  LeadListFilter,
  LeadListResult,
  LeadPatchAttributes,
  LeadRecord,
  LeadRepository,
  LeadWritable,
} from './lead.repository';

export { createLeadService } from './lead.service';
export type { LeadCreateInput, LeadService, LeadSideEffects, LeadUpdateInput } from './lead.service';

export { serializeLead, serializeLeads } from './lead.serialize';
export type { SerializedLead } from './lead.serialize';

export * from './lead.schemas';

/**
 * Routes live at `/leads`, so the orchestrator mounts this at the API root.
 * Mounting is deliberately not done here.
 */
export { buildLeadRouter, createLeadRouter, leadRouter } from './lead.routes';
