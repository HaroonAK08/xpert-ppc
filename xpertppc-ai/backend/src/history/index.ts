/**
 * Historical analysis: the shape history would take.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT THIS MODULE IS, AND IS NOT
 * ──────────────────────────────────────────────────────────────────────────
 * The product analyses ONE snapshot. There is no history store, no second
 * period, no training data and no model. That is the honest state.
 *
 * What is here is the structure history would need: stable identity, a dated
 * observation, a series that refuses to be built from incomparable periods,
 * deduplication that cannot double-count, and a declared interface for each
 * analysis that history would make possible. Exactly one of those analyses —
 * the difference between two aligned periods — computes a number, because it
 * is arithmetic on measured values and needs no model. The rest return a
 * stated refusal.
 *
 * NOTHING IN THIS MODULE IS CALLED BY THE REQUEST PATH. No route, engine or
 * adapter imports it. See HISTORICAL_AND_ML.md for exactly what would have to
 * be built first, and why building it before the data exists would produce
 * confident output about nothing.
 */

export {
  MS_PER_DAY,
  PERIOD_ALIGNMENTS,
  addDays,
  alignPeriods,
  comparePeriods,
  daysBetween,
  gapPeriodCount,
  isIsoDate,
  isWholeCalendarMonth,
  makePeriod,
  periodLengthDays,
  periodsOverlap,
  samePeriod,
  toIsoDate,
  toUtcMillis,
} from './period';
export type {
  AlignmentFailure,
  AlignmentFailureCode,
  AlignmentResult,
  DatePeriod,
  IsoDate,
  PeriodAlignment,
  PeriodFailureCode,
  PeriodGap,
  PeriodResult,
} from './period';

export {
  ACCOUNT_NAME_FALLBACK,
  DECLARED_ACCOUNT_KEY,
  DECLARED_CAMPAIGN_KEY,
  DEFAULT_ACCOUNT_STRATEGIES,
  DEFAULT_CAMPAIGN_STRATEGIES,
  NORMALIZED_CAMPAIGN_NAME,
  PLATFORM_ACCOUNT_ID,
  PLATFORM_CAMPAIGN_ID,
  describeIdentityStrategies,
  normalizeEntityName,
  resolveAccountIdentity,
  resolveCampaignIdentity,
} from './identity';
export type {
  AccountIdentity,
  AccountIdentityInput,
  AccountIdentityStrategy,
  CampaignIdentity,
  CampaignIdentityInput,
  CampaignIdentityStrategy,
  EntityIdentity,
  EntityLevel,
  IdentityResolution,
  IdentityStrategy,
  IdentityStrength,
} from './identity';

export {
  buildSeries,
  dedupeObservations,
  earliestObservation,
  isDerivedMetric,
  isTotalField,
  latestObservation,
  makeObservation,
  metricPoints,
  observationId,
  observationValue,
  seriesCoverage,
  usableObservations,
} from './observation';
export type {
  DedupeOutcome,
  EntityRef,
  HistoryMetric,
  MetricPoint,
  Observation,
  ObservationInput,
  ObservationResult,
  ObservationSeries,
  ObservationSource,
  RestatedField,
  Restatement,
  SeriesCoverage,
  SeriesFailureCode,
  SeriesResult,
} from './observation';

export {
  CAPABILITY_REQUIREMENTS,
  HISTORY_CAPABILITIES,
  capabilityReadiness,
  capabilityRequirement,
  implementedCapabilities,
} from './capabilities';
export type {
  CapabilityReadiness,
  CapabilityRequirement,
  HistoryCapability,
  RequirementUnit,
  ThresholdBasis,
} from './capabilities';

export {
  LABELLED_TRAINING_EXAMPLES,
  analyzeTrend,
  clusterCampaigns,
  detectChangePoints,
  detectStatisticalAnomalies,
  forecastMetric,
  periodOverPeriod,
  periodOverPeriodAll,
  predictPerformance,
} from './analysis';
export type {
  AnomalyComputed,
  AnomalyResult,
  CampaignCluster,
  ChangeAssessment,
  ChangeDirection,
  ChangePoint,
  ChangePointComputed,
  ChangePointResult,
  ClusteringComputed,
  ClusteringResult,
  ForecastComputed,
  ForecastPoint,
  ForecastResult,
  InsufficientHistory,
  NotComparable,
  NotImplemented,
  PeriodOverPeriodChange,
  PeriodOverPeriodResult,
  PredictionComputed,
  PredictionFeatures,
  PredictionResult,
  StatisticalAnomaly,
  TrendComputed,
  TrendResult,
} from './analysis';

export {
  DEFAULT_FRESHNESS_POLICY,
  DEFAULT_RESTATEMENT_WINDOW_DAYS,
  advanceCursor,
  assessFreshness,
  newSyncCursor,
  planIncrementalSync,
} from './freshness';
export type { FreshnessAssessment, FreshnessPolicy, FreshnessState, SyncCursor, SyncPlan } from './freshness';

export { observationsFromDataset } from './ingest';
export type { DatasetIngestResult, IngestOptions, SkippedCampaign } from './ingest';
