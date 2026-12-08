import { Router, type Request, type RequestHandler } from 'express';
import { ValidationError } from '../../core/errors';
import { authenticate } from '../../http/middleware/authenticate';
import { asyncHandler } from '../../http/middleware/error-handler';
import { captureLimiter } from '../../http/middleware/rate-limit';
import { validate } from '../../http/middleware/validate';
import { created, ok } from '../../http/respond';
import { createLeadRepository, createLeadService, serializeLead, type LeadService } from '../lead';
import { createLeadSideEffects } from '../../wiring/lead-side-effects';
import { captureSchema, idempotencyKeySchema, type CaptureBody } from './capture.schemas';
import { createCaptureService, type CaptureContext, type CaptureService } from './capture.service';

/**
 * Activity and outbox rows are written through the shared wiring, so a lead that
 * arrives from a form is indistinguishable downstream from one typed in by hand.
 * `actorType: 'api'` is what tells them apart in the audit trail.
 */
function defaultLeadServiceFor(context: CaptureContext): LeadService {
  return createLeadService(
    createLeadRepository(),
    createLeadSideEffects({
      actorType: 'api',
      actorId: context.actor?.id ?? null,
      actorName: context.actor?.name ?? 'Capture API',
      correlationId: context.correlationId,
    }),
  );
}

function header(req: Request, name: string): string {
  return (req.header(name) ?? '').slice(0, 500);
}

function readIdempotencyKey(req: Request): string | null {
  const raw = req.header('idempotency-key');
  if (!raw) return null;
  const parsed = idempotencyKeySchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError('Idempotency-Key must be between 1 and 200 characters.');
  }
  return parsed.data;
}

function toContext(req: Request): CaptureContext {
  // `req.ip` honours X-Forwarded-For only from a proxy named in TRUST_PROXY;
  // otherwise it IS the socket address. Where the two differ the socket address
  // is the one no client can choose, so it is recorded too: this value becomes
  // consent evidence, and evidence a visitor can dictate is not evidence.
  const socketIp = req.socket.remoteAddress ?? '';
  const reportedIp = req.ip ?? '';

  const context: CaptureContext = {
    ip: reportedIp,
    socketIp: socketIp === reportedIp ? undefined : socketIp,
    userAgent: header(req, 'user-agent'),
    referer: header(req, 'referer'),
    correlationId: req.requestId ?? null,
    idempotencyKey: readIdempotencyKey(req),
  };
  if (req.auth?.kind === 'api_key') {
    context.actor = { id: req.auth.keyId, name: req.auth.label };
  }
  return context;
}

export type CaptureRouterOptions = {
  service?: CaptureService;
  /** Overridable so tests can exercise the route without burning the real quota. */
  limiter?: RequestHandler;
};

export function createCaptureRouter(options: CaptureRouterOptions = {}): Router {
  const service = options.service ?? createCaptureService({ leadServiceFor: defaultLeadServiceFor });
  const limiter = options.limiter ?? captureLimiter;
  const router = Router();

  /**
   * Public: the toolkit form posts here straight from a browser. An API key is
   * accepted but not required — `authenticate` only attributes the submission,
   * it never gates it, because gating would break the one caller this exists for.
   */
  router.post(
    '/capture',
    limiter,
    authenticate,
    validate(captureSchema),
    asyncHandler(async (req, res) => {
      const result = await service.capture(req.body as CaptureBody, toContext(req));
      // 200 for a replay, 201 for a lead this request actually created: the
      // status says whether anything changed, which a retrying client needs.
      if (result.replayed) {
        ok(res, serializeLead(result.lead), { idempotent: true });
        return;
      }
      created(res, serializeLead(result.lead));
    }),
  );

  return router;
}

/** Mounted by the orchestrator, deliberately not here. */
export const captureRouter: Router = createCaptureRouter();
