import { Router } from 'express';
import {
  CURRENCY_DEFINITIONS,
  INDUSTRY_DEFINITIONS,
  MARKET_DEFINITIONS,
  METRIC_DEFINITIONS,
  PLATFORM_DEFINITIONS,
  industryOptions,
} from '../config';
import { BENCHMARK_SOURCES, DATASET_VERSION, getBenchmarkAvailability } from '../benchmarks';

/**
 * The configuration registry, served to the browser.
 *
 * The form used to carry its own copy of the industry list — 13 entries
 * against the backend's taxonomy and the dataset's 24 — with nothing keeping
 * the three in step. A user could pick an industry the server did not have, or
 * fail to pick one the dataset did. One list, served from where it is defined,
 * removes the class of bug rather than the instance.
 */
export const configRouter = Router();

configRouter.get('/config', (_req, res) => {
  res.json({
    datasetVersion: DATASET_VERSION,
    markets: MARKET_DEFINITIONS.map((market) => ({
      id: market.id,
      label: market.label,
      description: market.description,
      coverage: market.coverage,
      unavailableReason: market.unavailableReason,
    })),
    platforms: PLATFORM_DEFINITIONS.map((platform) => ({
      id: platform.id,
      label: platform.label,
      slug: platform.slug,
      campaignTypes: platform.campaignTypes,
    })),
    // Ordered for a dropdown, and carrying subcategories so the form can ask
    // the follow-up question the benchmark engine will require anyway.
    industries: industryOptions(),
    currencies: CURRENCY_DEFINITIONS,
    metrics: METRIC_DEFINITIONS.map((metric) => ({
      id: metric.id,
      label: metric.label,
      unit: metric.unit,
      direction: metric.direction,
      formula: metric.formula,
      platformDefinition: metric.platformDefinition,
    })),
    sources: BENCHMARK_SOURCES.map((source) => ({
      id: source.id,
      name: source.name,
      url: source.url,
      publishedAt: source.publishedAt,
      collectionPeriod: source.collectionPeriod,
      sampleSize: source.sampleSize,
      market: source.market,
      platform: source.platform,
      confidence: source.confidence,
    })),
  });
});

/**
 * What WILL and will not be benchmarked, answered before a file is uploaded.
 *
 * Lets the form tell someone that Pakistan has no comparison data while they
 * are still choosing, instead of after they have waited for an analysis.
 */
configRouter.get('/config/availability', (req, res) => {
  const market = String(req.query.market ?? '');
  const platform = String(req.query.platform ?? '');
  const industry = typeof req.query.industry === 'string' && req.query.industry.trim() !== ''
    ? req.query.industry.trim()
    : null;

  const knownMarket = MARKET_DEFINITIONS.find((entry) => entry.id === market);
  const knownPlatform = PLATFORM_DEFINITIONS.find((entry) => entry.id === platform);
  if (!knownMarket || !knownPlatform) {
    res.status(400).json({
      error: 'Specify a supported market and platform.',
      markets: MARKET_DEFINITIONS.map((entry) => entry.id),
      platforms: PLATFORM_DEFINITIONS.map((entry) => entry.id),
    });
    return;
  }

  const industryDefinition = INDUSTRY_DEFINITIONS.find((entry) => entry.id === industry);
  res.json({
    ...getBenchmarkAvailability(knownMarket.id, knownPlatform.id, industry),
    marketCoverage: knownMarket.coverage,
    marketUnavailableReason: knownMarket.unavailableReason,
    requiresSubcategory: (industryDefinition?.subcategories.length ?? 0) > 0,
    subcategories: industryDefinition?.subcategories ?? [],
  });
});
