/**
 * Metric definitions — the single place a formula is written down.
 *
 * Two metrics with the same name are not necessarily the same quantity. A
 * Google Search CTR measures how often someone who typed a query clicked the
 * answer; a Meta link CTR measures how often someone who was interrupted
 * clicked anyway. Both are clicks ÷ impressions, and comparing one to the
 * other tells you nothing. `platformDefinition` records that difference so the
 * report can state which one it is showing.
 */

import type { Platform } from './platforms';

export const METRICS = ['ctr', 'cpc', 'cpm', 'conversionRate', 'cpa', 'roas'] as const;
export type MetricKey = (typeof METRICS)[number];

/** Metrics denominated in money. Only these need a currency check. */
export const MONEY_METRICS: readonly MetricKey[] = ['cpc', 'cpm', 'cpa'];

export type MetricUnit = 'percent' | 'currency' | 'ratio';
export type MetricDirection = 'higher_is_better' | 'lower_is_better';

export type MetricDefinition = {
  id: MetricKey;
  label: string;
  unit: MetricUnit;
  direction: MetricDirection;
  /** Written as the report should be able to show it. */
  formula: string;
  numerator: string;
  denominator: string;
  /** True when the account figure must be aggregated before dividing. */
  weighted: boolean;
  platformDefinition: Record<Platform, string>;
};

export const METRIC_DEFINITIONS: readonly MetricDefinition[] = [
  {
    id: 'ctr',
    label: 'Click-through rate',
    unit: 'percent',
    direction: 'higher_is_better',
    formula: 'Clicks ÷ Impressions × 100',
    numerator: 'clicks',
    denominator: 'impressions',
    weighted: true,
    platformDefinition: {
      google_ads: 'Clicks on an ad divided by impressions. On Search this is response to a query the user typed.',
      meta_ads: 'Link clicks divided by impressions. This is response to an ad in a feed, not to a search.',
    },
  },
  {
    id: 'cpc',
    label: 'Cost per click',
    unit: 'currency',
    direction: 'lower_is_better',
    formula: 'Cost ÷ Clicks',
    numerator: 'cost',
    denominator: 'clicks',
    weighted: true,
    platformDefinition: {
      google_ads: 'Average amount paid per click in the search or display auction.',
      meta_ads: 'Average amount paid per link click.',
    },
  },
  {
    id: 'cpm',
    label: 'Cost per 1,000 impressions',
    unit: 'currency',
    direction: 'lower_is_better',
    formula: 'Cost ÷ Impressions × 1,000',
    numerator: 'cost',
    denominator: 'impressions',
    weighted: true,
    platformDefinition: {
      google_ads: 'Cost of a thousand ad impressions.',
      meta_ads: 'Cost of a thousand ad impressions. Meta reports impressions, not reach, for this.',
    },
  },
  {
    id: 'conversionRate',
    label: 'Conversion rate',
    unit: 'percent',
    direction: 'higher_is_better',
    formula: 'Conversions ÷ Clicks × 100',
    numerator: 'conversions',
    denominator: 'clicks',
    weighted: true,
    platformDefinition: {
      google_ads: 'Conversions divided by clicks. What counts as a conversion is whatever the account is configured to count.',
      meta_ads: 'Results divided by link clicks. "Results" depends on the campaign objective, so two Meta accounts can report this differently.',
    },
  },
  {
    id: 'cpa',
    label: 'Cost per conversion',
    unit: 'currency',
    direction: 'lower_is_better',
    formula: 'Cost ÷ Conversions',
    numerator: 'cost',
    denominator: 'conversions',
    weighted: true,
    platformDefinition: {
      google_ads: 'Cost divided by conversions, using the account’s own conversion definition.',
      meta_ads: 'Cost divided by results, using the campaign objective’s own result definition.',
    },
  },
  {
    id: 'roas',
    label: 'Return on ad spend',
    unit: 'ratio',
    direction: 'higher_is_better',
    formula: 'Conversion value ÷ Cost',
    numerator: 'conversionValue',
    denominator: 'cost',
    weighted: true,
    platformDefinition: {
      google_ads: 'Conversion value divided by cost. Requires conversion value tracking to be configured.',
      meta_ads: 'Purchase conversion value divided by amount spent. Requires the pixel or Conversions API to report value.',
    },
  },
];

const BY_ID = new Map(METRIC_DEFINITIONS.map((metric) => [metric.id, metric]));

export function findMetric(id: string | null | undefined): MetricDefinition | null {
  return typeof id === 'string' ? BY_ID.get(id as MetricKey) ?? null : null;
}

export const METRIC_DIRECTION: Record<MetricKey, MetricDirection> = Object.fromEntries(
  METRIC_DEFINITIONS.map((metric) => [metric.id, metric.direction]),
) as Record<MetricKey, MetricDirection>;

export const METRIC_LABELS: Record<MetricKey, string> = Object.fromEntries(
  METRIC_DEFINITIONS.map((metric) => [metric.id, metric.label]),
) as Record<MetricKey, string>;
