/**
 * The automation module's public surface.
 *
 * Mongoose stops at this boundary: callers get plain records and functions.
 * The router is exported but never mounted here — `src/app.ts` is the
 * orchestrator's, and a module that mounts itself is a module you cannot leave
 * out of a deployment.
 */
export {
  AutomationRule,
  ensureAutomationRuleIndexes,
  type AutomationRuleAttrs,
  type AutomationRuleDocument,
} from './automation.model';

export {
  AutomationRun,
  ensureAutomationRunIndexes,
  type AutomationActionRun,
  type AutomationRunAttrs,
  type AutomationRunDocument,
} from './run.model';

export { resolveField, evaluateCondition, evaluateAll } from './conditions';

export {
  executeAction,
  enrollInSequence,
  sendAutomationEmail,
  type ActionContext,
  type ActionLeadService,
  type ActionResult,
} from './actions';

export {
  createAutomationService,
  createDefaultAutomationService,
  type AutomationRuleRecord,
  type AutomationRunRecord,
  type AutomationService,
  type AutomationServiceDeps,
  type CreateRuleInput,
  type DryRunResult,
  type ListRulesFilter,
  type Paged,
  type RuleRunResult,
  type UpdateRuleInput,
} from './automation.service';

export {
  dispatchPendingEvents,
  registerAutomationHandlers,
  type DispatchSummary,
} from './dispatcher';

export * from './automation.schemas';

export { buildAutomationRouter, createAutomationRouter } from './automation.routes';

import { ensureAutomationRuleIndexes } from './automation.model';
import { ensureAutomationRunIndexes } from './run.model';

/**
 * Both index builds. The run collection's unique index IS the idempotency
 * guarantee, so anything that dispatches awaits this before its first tick
 * rather than racing an index that is still being built.
 */
export async function ensureAutomationIndexes(): Promise<void> {
  await Promise.all([ensureAutomationRuleIndexes(), ensureAutomationRunIndexes()]);
}
