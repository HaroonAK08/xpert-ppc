export {
  Suppression,
  suppressionKey,
  suppressionSchema,
  type SuppressionAttrs,
  type SuppressionDocument,
} from './suppression.model';

export {
  findSuppression,
  isSuppressed,
  list,
  serializeSuppression,
  serializeSuppressions,
  suppress,
  unsuppress,
  type SerializedSuppression,
  type SuppressInput,
  type SuppressionListOptions,
  type SuppressionListResult,
} from './suppression.service';

/**
 * Routes live at `/suppressions`, so the orchestrator mounts this under the API
 * prefix. Mounting is deliberately not done here.
 */
export { createSuppressionRouter, suppressionRouter } from './suppression.routes';
