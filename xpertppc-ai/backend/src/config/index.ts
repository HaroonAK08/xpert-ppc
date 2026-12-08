/**
 * The canonical configuration registry.
 *
 * Everything that describes WHAT is being analysed — platform, market,
 * industry, subcategory, campaign type, currency, metric definitions — is
 * defined here once and imported everywhere else. The form, the route, the
 * benchmark engine, the grader and the report all read these same values, so
 * there is no second list to drift out of step with this one.
 */

export { config } from './env';

export { MARKETS, MARKET_DEFINITIONS, findMarket, isKnownMarket } from './markets';
export type { Market, MarketDefinition, BenchmarkCoverage } from './markets';

export {
  PLATFORMS,
  PLATFORM_DEFINITIONS,
  CAMPAIGN_TYPES,
  findPlatform,
  platformFromSlug,
  isKnownPlatform,
  supportsCampaignType,
} from './platforms';
export type { Platform, PlatformDefinition, CampaignType } from './platforms';

export {
  INDUSTRY_DEFINITIONS,
  OTHER_INDUSTRY_ID,
  normalizeIndustryId,
  findIndustry,
  findSubcategory,
  isKnownIndustry,
  resolveIndustryId,
  benchmarkKeyFor,
  requiresSubcategory,
  reachableBenchmarkKeys,
  industryOptions,
} from './industries';
export type { IndustryDefinition, IndustrySubcategory } from './industries';

export {
  METRICS,
  METRIC_DEFINITIONS,
  MONEY_METRICS,
  METRIC_DIRECTION,
  METRIC_LABELS,
  findMetric,
} from './metrics';
export type { MetricKey, MetricDefinition, MetricUnit, MetricDirection } from './metrics';

export { CURRENCY_DEFINITIONS, findCurrency, isKnownCurrency, sameCurrency } from './currencies';
export type { CurrencyDefinition } from './currencies';

export { resolveConfiguration, describeConfiguration, toAuditContext } from './resolve';
export type {
  ConfigurationField,
  ConfigurationInput,
  ConfigurationIssue,
  ConfigurationResult,
  ResolvedConfiguration,
} from './resolve';
