export { captureSchema, idempotencyKeySchema, type CaptureBody } from './capture.schemas';

export {
  CaptureIdempotency,
  IDEMPOTENCY_TTL_MS,
  buildConsent,
  buildLeadInput,
  createCaptureService,
  createIdempotencyStore,
  type CaptureContext,
  type CaptureDeps,
  type CaptureIdempotencyAttributes,
  type CaptureResult,
  type CaptureService,
  type IdempotencyStore,
  type Reservation,
} from './capture.service';

/**
 * Routes live at `/capture`, so the orchestrator mounts this at the API root.
 * Mounting is deliberately not done here.
 */
export { captureRouter, createCaptureRouter, type CaptureRouterOptions } from './capture.routes';
