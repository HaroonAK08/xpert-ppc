import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { env } from './config/env';
import { logger } from './infra/logger';
import { errorHandler, notFoundHandler } from './http/middleware/error-handler';
import { requestId } from './http/middleware/request-id';
import { healthRouter } from './http/routes/health';
import { buildLeadRouter } from './modules/lead';
import { activityRouter } from './modules/activity';
import { captureRouter } from './modules/capture';
import { createCaptureRouter } from './modules/capture/capture.routes';
import { apiKeyRouter } from './modules/apikey';
import { buildAutomationRouter } from './modules/automation';
import { suppressionRouter } from './modules/suppression';
import { reportingRouter } from './modules/reporting';
import { sequenceRouter } from './modules/sequence';
import { unsubscribeRouter } from './modules/mail';
import { authenticate } from './http/middleware/authenticate';
import { requireAuth, requireScope } from './http/middleware/authorize';
import { createLeadSideEffects } from './wiring/lead-side-effects';

export type AppOptions = {
  /**
   * Overrides the capture rate limiter. Production always uses the real one;
   * a multi-scenario test would otherwise exhaust a 10-per-10-minute budget and
   * fail for a reason unrelated to what it is testing.
   */
  captureLimiter?: express.RequestHandler;
};

export function createApp(options: AppOptions = {}): Express {
  const app = express();

  // Only a named proxy may set X-Forwarded-For. Unset means trust nobody, so an
  // unproxied deployment cannot be spoofed by default; a misconfiguration costs
  // accuracy behind a load balancer rather than silently handing every caller
  // the ability to forge their own IP.
  app.set('trust proxy', env.TRUST_PROXY === '' ? false : env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(requestId);
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        // No Origin header: server-to-server or curl. Browsers always send one,
        // so this is not a CORS bypass for the cases CORS protects.
        if (!origin || env.corsOrigins.includes(origin)) return callback(null, true);
        callback(null, false);
      },
      credentials: true,
    }),
  );
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      autoLogging: { ignore: (req) => req.url === '/health' || req.url === '/ready' },
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  app.use(healthRouter);

  // Populates req.auth from a bearer token or x-api-key. It never rejects —
  // requireAuth/requireScope on each router decide. Splitting the two is what
  // stops "forgot to authenticate" from reading as "allowed".
  app.use(authenticate);

  /**
   * Mounted at the ROOT, not under /api/v1: the unsubscribe URL is built from
   * API_PUBLIC_URL + /unsubscribe/:leadId and is already inside sent emails.
   * Links in an inbox cannot be re-pointed later, so this path is permanent.
   */
  app.use(unsubscribeRouter);

  /**
   * PUBLIC first. `app.use('/api/v1', requireAuth, router)` runs requireAuth for
   * every /api/v1 request that reaches it, not only the ones its router handles,
   * so anything mounted behind it is gated too. Capture must stay reachable by a
   * stranger submitting a form, so it is mounted ahead of the gate.
   */
  app.use(
    '/api/v1',
    options.captureLimiter ? createCaptureRouter({ limiter: options.captureLimiter }) : captureRouter,
  );

  /**
   * Everything below is private. `requireAuth` is applied at the mount point
   * rather than inside each router: the lead and activity routers were written
   * before auth existed and shipped without it, and no single module's tests
   * could see the gap. Gating here means a route cannot be missed by forgetting
   * a line in a handler file. Lead data is personal data.
   *
   * `requireScope` matters for API keys specifically. A key issued only for
   * `capture:write` must not be able to read every lead's PII, delete records,
   * or author automation rules that send mail. A human bearer token holds every
   * scope, so this reads the same for both kinds of caller.
   */
  app.use(
    '/api/v1',
    requireAuth,
    requireScope('leads:read'),
    buildLeadRouter(
      createLeadSideEffects({ actorType: 'system', actorName: 'System' }),
    ),
  );
  app.use('/api/v1', requireAuth, requireScope('leads:read'), activityRouter);
  app.use('/api/v1', requireAuth, requireScope('leads:write'), apiKeyRouter);
  app.use('/api/v1', requireAuth, requireScope('leads:write'), buildAutomationRouter());
  app.use('/api/v1', requireAuth, requireScope('leads:write'), suppressionRouter);
  app.use('/api/v1', requireAuth, requireScope('leads:read'), reportingRouter);
  app.use('/api/v1', requireAuth, requireScope('leads:write'), sequenceRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
