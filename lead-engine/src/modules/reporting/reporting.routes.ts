import { Router } from 'express';
import { asyncHandler } from '../../http/middleware/error-handler';
import { requireAuth } from '../../http/middleware/authorize';
import { validate } from '../../http/middleware/validate';
import { ok } from '../../http/respond';
import {
  activitySummary,
  automationStats,
  conversionStats,
  emailStats,
  leadTrend,
  leadsBySource,
  overview,
  queueHealth,
  sequenceStats,
} from './reporting.service';
import {
  limitQuerySchema,
  topRulesQuerySchema,
  trendQuerySchema,
  windowQuerySchema,
  type LimitQuery,
  type TopRulesQuery,
  type TrendQuery,
  type WindowQuery,
} from './reporting.schemas';

/**
 * Full paths are declared here rather than relying on a mount prefix, so the
 * orchestrator can mount this router anywhere without the URLs shifting.
 *
 * Every route is behind `requireAuth`. These endpoints aggregate the whole
 * database — counts by source, who unsubscribed and why — which is exactly the
 * shape of data that should never be readable anonymously.
 *
 * `meta` carries the window a number was counted over wherever one applies, plus
 * `generatedAt`. A count with no stated window is a number nobody can verify.
 */

/** Windowed numbers say which range they cover; `generatedAt` dates the snapshot. */
function windowMeta(window: { from: Date; to: Date }): Record<string, unknown> {
  return {
    window: { from: window.from.toISOString(), to: window.to.toISOString() },
    generatedAt: new Date().toISOString(),
  };
}

function snapshotMeta(): Record<string, unknown> {
  // 'all-time' is stated explicitly so an unlabelled number is never assumed to
  // cover some recent window.
  return { window: 'all-time', generatedAt: new Date().toISOString() };
}

export function createReportingRouter(): Router {
  const router = Router();

  router.get(
    '/reports/overview',
    requireAuth,
    asyncHandler(async (_req, res) => {
      ok(res, await overview(), snapshotMeta());
    }),
  );

  router.get(
    '/reports/leads/sources',
    requireAuth,
    validate(limitQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const { limit } = req.query as unknown as LimitQuery;
      ok(res, await leadsBySource(limit), { ...snapshotMeta(), limit });
    }),
  );

  router.get(
    '/reports/leads/trend',
    requireAuth,
    validate(trendQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const query = req.query as unknown as TrendQuery;
      const points = await leadTrend(query);
      ok(res, points, { ...windowMeta(query), interval: query.interval, buckets: points.length });
    }),
  );

  router.get(
    '/reports/conversion',
    requireAuth,
    asyncHandler(async (_req, res) => {
      ok(res, await conversionStats(), snapshotMeta());
    }),
  );

  router.get(
    '/reports/automations',
    requireAuth,
    validate(topRulesQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const { limit } = req.query as unknown as TopRulesQuery;
      ok(res, await automationStats(limit), { ...snapshotMeta(), topRuleLimit: limit });
    }),
  );

  router.get(
    '/reports/email',
    requireAuth,
    asyncHandler(async (_req, res) => {
      ok(res, await emailStats(), snapshotMeta());
    }),
  );

  router.get(
    '/reports/sequences',
    requireAuth,
    asyncHandler(async (_req, res) => {
      ok(res, await sequenceStats(), snapshotMeta());
    }),
  );

  router.get(
    '/reports/queue',
    requireAuth,
    asyncHandler(async (_req, res) => {
      // Point-in-time, not a window: queue depth is a reading, not a count over
      // a range, and `generatedAt` is what makes it interpretable.
      ok(res, await queueHealth(), { generatedAt: new Date().toISOString() });
    }),
  );

  router.get(
    '/reports/activity',
    requireAuth,
    validate(windowQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const window = req.query as unknown as WindowQuery;
      ok(res, await activitySummary(window), windowMeta(window));
    }),
  );

  return router;
}

export const reportingRouter: Router = createReportingRouter();
