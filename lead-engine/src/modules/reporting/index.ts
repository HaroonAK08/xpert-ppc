export {
  EMAIL_ACTIONS,
  UNKNOWN_BUCKET,
  activitySummary,
  automationStats,
  conversionStats,
  emailStats,
  leadTotals,
  leadTrend,
  leadsBySource,
  overview,
  queueHealth,
  sequenceStats,
  type ActivitySummary,
  type ActivityWindow,
  type AutomationRuleStat,
  type AutomationStats,
  type ConversionStats,
  type EmailAction,
  type EmailStats,
  type LeadSourceCount,
  type LeadTotals,
  type QueueHealth,
  type ReportingOverview,
  type SequenceStats,
  type TrendInterval,
  type TrendOptions,
  type TrendPoint,
} from './reporting.service';

export {
  DEFAULT_WINDOW_DAYS,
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
 * Routes live at `/reports/*`, so the orchestrator mounts this under the API
 * prefix. Mounting is deliberately not done here.
 */
export { createReportingRouter, reportingRouter } from './reporting.routes';
