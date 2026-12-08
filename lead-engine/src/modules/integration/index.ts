/**
 * Phase 7: the external integration boundary.
 *
 * Nothing here contacts a live third party. It is the seam an adapter plugs
 * into, built now so that adding a real CRM later is a new file under
 * `infra/integrations/` plus one `registerIntegration()` call — not a change to
 * the lead, automation or sequence modules.
 *
 * SOURCE OF TRUTH: the internal lead. A remote system is a replica. When the two
 * disagree, the configured `ConflictPolicy` decides, `local_wins` is the default,
 * and the decision is always written to the lead's timeline.
 *
 * NOT IMPLEMENTED, deliberately: no live CRM adapter ships. Writing one against
 * an API we have no credentials for would be untested code pretending to be a
 * feature. `tests/integration/integration.boundary.test.ts` exercises the seam
 * with an in-memory adapter instead.
 */
export { ExternalIdentityModel, ensureIdentityIndexes, type ExternalIdentityAttrs } from './identity.model';
export {
  registerIntegration,
  getIntegration,
  listIntegrations,
  clearIntegrations,
  integrationHealth,
  type IntegrationStatus,
} from './registry';
export {
  toIntegrationView,
  pushChecksum,
  findIdentity,
  pushLead,
  resolveConflict,
} from './sync.service';
