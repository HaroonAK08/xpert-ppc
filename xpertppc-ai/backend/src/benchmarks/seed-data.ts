/**
 * Benchmark values. RESEARCH-AGENT-OWNED.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE RULE THIS FILE EXISTS TO HONOUR
 * ──────────────────────────────────────────────────────────────────────────
 * Every number below was read from the source page named in its `sourceId`.
 * Nothing here was reconstructed from memory, averaged across categories,
 * converted between currencies, or carried over from another market or
 * platform. Where a figure could not be verified it is simply absent, and the
 * engine reports "benchmark unavailable" — which is a correct answer.
 *
 * Provenance, verification status and the full gap list live in
 * BENCHMARK_SOURCES.md at the repo root. Read it before changing anything here.
 *
 * ── Units (must match engines/analyze.ts) ─────────────────────────────────
 *   ctr, conversionRate  percentage POINTS (6.64 means 6.64%), matching
 *                        `percent()` in engines/analyze.ts, which is ratio*100.
 *   cpc, cpa             money, in `currency`.
 *
 * ── Metric mapping ────────────────────────────────────────────────────────
 *   The sources publish "cost per lead". `MetricKey` has no `cpl`; CPL is the
 *   cost of one tracked conversion, which is exactly `cpa`. Mapped, not
 *   invented. No source read for this dataset publishes CPM or ROAS, so
 *   neither metric is seeded for either platform.
 *
 * ── Industry slugs ────────────────────────────────────────────────────────
 *   Slugs come from ./taxonomy.ts where the source's own category maps to one
 *   unambiguously. Source categories with no taxonomy equivalent keep a
 *   descriptive kebab-case slug: those rows are inert for matching today but
 *   are real, attributable figures that light up the moment the taxonomy
 *   gains the slug or alias. `other` carries each report's cross-industry
 *   figure, as taxonomy.ts specifies.
 *
 *   Deliberately NOT mapped: `automotive`. Both sources split automotive into
 *   "For Sale" and "Repair, Service & Parts", whose figures differ by up to
 *   2.6x (Google CVR 6.01% vs 15.51%), and the taxonomy's aliases point at
 *   both. Picking one would hand half of automotive advertisers the other
 *   half's economics. See BENCHMARK_SOURCES.md § Taxonomy gaps.
 */

import type { BenchmarkRecord } from '../contracts/audit';

/** Dataset version. Bump when values change. */
export const DATASET_VERSION = '2026.1';

export const BENCHMARK_RECORDS: BenchmarkRecord[] = [
/* ── Google Ads · global_us · search · WordStream/LocaliQ 2026 ──────────
 * 13,474 US search campaigns, 1 Apr 2025 – 31 Mar 2026, medians, USD.
 * 23 published categories + the report-wide figure (stored as `other`).
 * `cpa` carries the report's "cost per lead" — the METRICS enum has no
 * `cpl`, and CPL is cost per tracked conversion, which is what CPA means.
 * ──────────────────────────────────────────────────────────────────── */
  // Animals & Pets
  { market: 'global_us', platform: 'google_ads', industry: 'animals-pets', campaignType: 'search', metric: 'ctr', value: 7.49, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'animals-pets', campaignType: 'search', metric: 'cpc', value: 4.06, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'animals-pets', campaignType: 'search', metric: 'conversionRate', value: 16.22, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'animals-pets', campaignType: 'search', metric: 'cpa', value: 31.5, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Apparel / Fashion & Jewelry
  { market: 'global_us', platform: 'google_ads', industry: 'apparel-fashion-jewelry', campaignType: 'search', metric: 'ctr', value: 6.64, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'apparel-fashion-jewelry', campaignType: 'search', metric: 'cpc', value: 4.44, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'apparel-fashion-jewelry', campaignType: 'search', metric: 'conversionRate', value: 4.5, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'apparel-fashion-jewelry', campaignType: 'search', metric: 'cpa', value: 97.51, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Arts & Entertainment
  { market: 'global_us', platform: 'google_ads', industry: 'arts-entertainment', campaignType: 'search', metric: 'ctr', value: 12.75, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'arts-entertainment', campaignType: 'search', metric: 'cpc', value: 1.63, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'arts-entertainment', campaignType: 'search', metric: 'conversionRate', value: 5.91, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'arts-entertainment', campaignType: 'search', metric: 'cpa', value: 26.84, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Attorneys & Legal Services
  { market: 'global_us', platform: 'google_ads', industry: 'legal-services', campaignType: 'search', metric: 'ctr', value: 5.87, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'legal-services', campaignType: 'search', metric: 'cpc', value: 9.87, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'legal-services', campaignType: 'search', metric: 'conversionRate', value: 5.55, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'legal-services', campaignType: 'search', metric: 'cpa', value: 131.63, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Automotive — For Sale
  { market: 'global_us', platform: 'google_ads', industry: 'automotive-for-sale', campaignType: 'search', metric: 'ctr', value: 8.28, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'automotive-for-sale', campaignType: 'search', metric: 'cpc', value: 2.27, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'automotive-for-sale', campaignType: 'search', metric: 'conversionRate', value: 6.01, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'automotive-for-sale', campaignType: 'search', metric: 'cpa', value: 44.26, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Automotive — Repair, Service & Parts
  { market: 'global_us', platform: 'google_ads', industry: 'automotive-repair-service-parts', campaignType: 'search', metric: 'ctr', value: 5.56, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'automotive-repair-service-parts', campaignType: 'search', metric: 'cpc', value: 4.35, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'automotive-repair-service-parts', campaignType: 'search', metric: 'conversionRate', value: 15.51, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'automotive-repair-service-parts', campaignType: 'search', metric: 'cpa', value: 29.96, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Beauty & Personal Care
  { market: 'global_us', platform: 'google_ads', industry: 'beauty-personal-care', campaignType: 'search', metric: 'ctr', value: 6.75, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'beauty-personal-care', campaignType: 'search', metric: 'cpc', value: 4.62, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'beauty-personal-care', campaignType: 'search', metric: 'conversionRate', value: 10.35, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'beauty-personal-care', campaignType: 'search', metric: 'cpa', value: 39.25, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Business Services
  { market: 'global_us', platform: 'google_ads', industry: 'b2b-services', campaignType: 'search', metric: 'ctr', value: 6.1, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'b2b-services', campaignType: 'search', metric: 'cpc', value: 5.87, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'b2b-services', campaignType: 'search', metric: 'conversionRate', value: 4.85, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'b2b-services', campaignType: 'search', metric: 'cpa', value: 93.69, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Career & Employment
  { market: 'global_us', platform: 'google_ads', industry: 'career-employment', campaignType: 'search', metric: 'ctr', value: 5.88, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'career-employment', campaignType: 'search', metric: 'cpc', value: 5.81, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'career-employment', campaignType: 'search', metric: 'conversionRate', value: 3.05, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'career-employment', campaignType: 'search', metric: 'cpa', value: 67.36, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Dentists & Dental Services
  { market: 'global_us', platform: 'google_ads', industry: 'dental', campaignType: 'search', metric: 'ctr', value: 5.66, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'dental', campaignType: 'search', metric: 'cpc', value: 8.0, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'dental', campaignType: 'search', metric: 'conversionRate', value: 10.67, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'dental', campaignType: 'search', metric: 'cpa', value: 72.97, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Education & Instruction
  { market: 'global_us', platform: 'google_ads', industry: 'education', campaignType: 'search', metric: 'ctr', value: 7.56, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'education', campaignType: 'search', metric: 'cpc', value: 4.81, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'education', campaignType: 'search', metric: 'conversionRate', value: 13.14, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'education', campaignType: 'search', metric: 'cpa', value: 77.48, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Finance & Insurance
  { market: 'global_us', platform: 'google_ads', industry: 'finance-insurance', campaignType: 'search', metric: 'ctr', value: 9.83, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'finance-insurance', campaignType: 'search', metric: 'cpc', value: 3.39, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'finance-insurance', campaignType: 'search', metric: 'conversionRate', value: 2.64, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'finance-insurance', campaignType: 'search', metric: 'cpa', value: 74.44, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Furniture
  { market: 'global_us', platform: 'google_ads', industry: 'furniture', campaignType: 'search', metric: 'ctr', value: 6.57, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'furniture', campaignType: 'search', metric: 'cpc', value: 3.97, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'furniture', campaignType: 'search', metric: 'conversionRate', value: 2.99, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'furniture', campaignType: 'search', metric: 'cpa', value: 106.7, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Health & Fitness
  { market: 'global_us', platform: 'google_ads', industry: 'health-fitness', campaignType: 'search', metric: 'ctr', value: 5.81, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'health-fitness', campaignType: 'search', metric: 'cpc', value: 6.17, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'health-fitness', campaignType: 'search', metric: 'conversionRate', value: 6.94, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'health-fitness', campaignType: 'search', metric: 'cpa', value: 67.36, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Home & Home Improvement
  { market: 'global_us', platform: 'google_ads', industry: 'home-services', campaignType: 'search', metric: 'ctr', value: 6.47, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'home-services', campaignType: 'search', metric: 'cpc', value: 8.33, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'home-services', campaignType: 'search', metric: 'conversionRate', value: 8.05, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'home-services', campaignType: 'search', metric: 'cpa', value: 90.92, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Industrial & Commercial
  { market: 'global_us', platform: 'google_ads', industry: 'industrial-commercial', campaignType: 'search', metric: 'ctr', value: 6.57, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'industrial-commercial', campaignType: 'search', metric: 'cpc', value: 5.87, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'industrial-commercial', campaignType: 'search', metric: 'conversionRate', value: 8.2, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'industrial-commercial', campaignType: 'search', metric: 'cpa', value: 75.19, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Personal Services
  { market: 'global_us', platform: 'google_ads', industry: 'personal-services', campaignType: 'search', metric: 'ctr', value: 7.16, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'personal-services', campaignType: 'search', metric: 'cpc', value: 7.17, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'personal-services', campaignType: 'search', metric: 'conversionRate', value: 12.34, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'personal-services', campaignType: 'search', metric: 'cpa', value: 54.6, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Physicians & Surgeons
  { market: 'global_us', platform: 'google_ads', industry: 'healthcare', campaignType: 'search', metric: 'ctr', value: 6.61, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'healthcare', campaignType: 'search', metric: 'cpc', value: 4.76, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'healthcare', campaignType: 'search', metric: 'conversionRate', value: 12.43, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'healthcare', campaignType: 'search', metric: 'cpa', value: 40.04, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Real Estate
  { market: 'global_us', platform: 'google_ads', industry: 'real-estate', campaignType: 'search', metric: 'ctr', value: 7.61, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'real-estate', campaignType: 'search', metric: 'cpc', value: 3.22, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'real-estate', campaignType: 'search', metric: 'conversionRate', value: 3.7, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'real-estate', campaignType: 'search', metric: 'cpa', value: 102.51, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Restaurants & Food
  { market: 'global_us', platform: 'google_ads', industry: 'restaurants-food', campaignType: 'search', metric: 'ctr', value: 6.83, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'restaurants-food', campaignType: 'search', metric: 'cpc', value: 2.05, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'restaurants-food', campaignType: 'search', metric: 'conversionRate', value: 8.05, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'restaurants-food', campaignType: 'search', metric: 'cpa', value: 30.57, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Shopping, Collectibles & Gifts
  { market: 'global_us', platform: 'google_ads', industry: 'ecommerce', campaignType: 'search', metric: 'ctr', value: 8.28, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'ecommerce', campaignType: 'search', metric: 'cpc', value: 4.14, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'ecommerce', campaignType: 'search', metric: 'conversionRate', value: 4.01, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'ecommerce', campaignType: 'search', metric: 'cpa', value: 49.4, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Sports & Recreation
  { market: 'global_us', platform: 'google_ads', industry: 'sports-recreation', campaignType: 'search', metric: 'ctr', value: 8.75, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'sports-recreation', campaignType: 'search', metric: 'cpc', value: 2.77, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'sports-recreation', campaignType: 'search', metric: 'conversionRate', value: 7.69, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'sports-recreation', campaignType: 'search', metric: 'cpa', value: 44.26, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Travel
  { market: 'global_us', platform: 'google_ads', industry: 'travel', campaignType: 'search', metric: 'ctr', value: 9.32, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'travel', campaignType: 'search', metric: 'cpc', value: 2.14, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'travel', campaignType: 'search', metric: 'conversionRate', value: 5.83, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'travel', campaignType: 'search', metric: 'cpa', value: 44.7, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // All industries (report-wide figure)
  { market: 'global_us', platform: 'google_ads', industry: 'other', campaignType: 'search', metric: 'ctr', value: 6.64, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'other', campaignType: 'search', metric: 'cpc', value: 5.42, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'other', campaignType: 'search', metric: 'conversionRate', value: 8.18, currency: null, sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'google_ads', industry: 'other', campaignType: 'search', metric: 'cpa', value: 66.69, currency: 'USD', sourceId: 'wordstream-google-ads-2026', confidence: 'verified', datasetVersion: DATASET_VERSION },

/* ── Meta Ads · global_us · TRAFFIC objective · LocaliQ/WordStream 2026 ─
 * 1,377 US Facebook traffic campaigns, 1 Apr 2025 – 30 Jun 2026, medians,
 * USD. Click economics only — the traffic objective publishes no
 * conversion metrics. Meta CTR here is Meta's own click-through rate and
 * is NOT comparable with Google Search CTR.
 * ──────────────────────────────────────────────────────────────────── */
  // Animals & Pets
  { market: 'global_us', platform: 'meta_ads', industry: 'animals-pets', campaignType: 'social', metric: 'ctr', value: 1.85, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'animals-pets', campaignType: 'social', metric: 'cpc', value: 0.51, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Apparel / Fashion & Jewelry
  { market: 'global_us', platform: 'meta_ads', industry: 'apparel-fashion-jewelry', campaignType: 'social', metric: 'ctr', value: 1.51, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'apparel-fashion-jewelry', campaignType: 'social', metric: 'cpc', value: 0.71, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Arts & Entertainment
  { market: 'global_us', platform: 'meta_ads', industry: 'arts-entertainment', campaignType: 'social', metric: 'ctr', value: 2.71, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'arts-entertainment', campaignType: 'social', metric: 'cpc', value: 0.34, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Attorneys & Legal Services
  { market: 'global_us', platform: 'meta_ads', industry: 'legal-services', campaignType: 'social', metric: 'ctr', value: 1.77, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'legal-services', campaignType: 'social', metric: 'cpc', value: 0.69, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Automotive — For Sale
  { market: 'global_us', platform: 'meta_ads', industry: 'automotive-for-sale', campaignType: 'social', metric: 'ctr', value: 1.47, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'automotive-for-sale', campaignType: 'social', metric: 'cpc', value: 0.7, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Automotive — Repair, Service & Parts
  { market: 'global_us', platform: 'meta_ads', industry: 'automotive-repair-service-parts', campaignType: 'social', metric: 'ctr', value: 1.51, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'automotive-repair-service-parts', campaignType: 'social', metric: 'cpc', value: 0.74, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Beauty & Personal Care
  { market: 'global_us', platform: 'meta_ads', industry: 'beauty-personal-care', campaignType: 'social', metric: 'ctr', value: 2.73, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'beauty-personal-care', campaignType: 'social', metric: 'cpc', value: 0.5, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Business Services
  { market: 'global_us', platform: 'meta_ads', industry: 'b2b-services', campaignType: 'social', metric: 'ctr', value: 1.64, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'b2b-services', campaignType: 'social', metric: 'cpc', value: 0.7, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Dentists & Dental Services
  { market: 'global_us', platform: 'meta_ads', industry: 'dental', campaignType: 'social', metric: 'ctr', value: 1.55, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'dental', campaignType: 'social', metric: 'cpc', value: 0.61, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Education & Instruction
  { market: 'global_us', platform: 'meta_ads', industry: 'education', campaignType: 'social', metric: 'ctr', value: 1.5, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'education', campaignType: 'social', metric: 'cpc', value: 0.7, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Finance & Insurance
  { market: 'global_us', platform: 'meta_ads', industry: 'finance-insurance', campaignType: 'social', metric: 'ctr', value: 1.46, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'finance-insurance', campaignType: 'social', metric: 'cpc', value: 0.86, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Furniture
  { market: 'global_us', platform: 'meta_ads', industry: 'furniture', campaignType: 'social', metric: 'ctr', value: 1.9, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'furniture', campaignType: 'social', metric: 'cpc', value: 0.64, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Health & Fitness
  { market: 'global_us', platform: 'meta_ads', industry: 'health-fitness', campaignType: 'social', metric: 'ctr', value: 1.86, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'health-fitness', campaignType: 'social', metric: 'cpc', value: 0.64, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Home & Home Improvement
  { market: 'global_us', platform: 'meta_ads', industry: 'home-services', campaignType: 'social', metric: 'ctr', value: 1.76, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'home-services', campaignType: 'social', metric: 'cpc', value: 0.63, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Industrial & Commercial
  { market: 'global_us', platform: 'meta_ads', industry: 'industrial-commercial', campaignType: 'social', metric: 'ctr', value: 2.06, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'industrial-commercial', campaignType: 'social', metric: 'cpc', value: 0.54, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Personal Services
  { market: 'global_us', platform: 'meta_ads', industry: 'personal-services', campaignType: 'social', metric: 'ctr', value: 1.93, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'personal-services', campaignType: 'social', metric: 'cpc', value: 0.67, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Physicians & Surgeons
  { market: 'global_us', platform: 'meta_ads', industry: 'healthcare', campaignType: 'social', metric: 'ctr', value: 1.9, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'healthcare', campaignType: 'social', metric: 'cpc', value: 0.61, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Real Estate
  { market: 'global_us', platform: 'meta_ads', industry: 'real-estate', campaignType: 'social', metric: 'ctr', value: 2.37, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'real-estate', campaignType: 'social', metric: 'cpc', value: 0.55, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Restaurants & Food
  { market: 'global_us', platform: 'meta_ads', industry: 'restaurants-food', campaignType: 'social', metric: 'ctr', value: 2.68, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'restaurants-food', campaignType: 'social', metric: 'cpc', value: 0.45, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Shopping, Collectibles & Gifts
  { market: 'global_us', platform: 'meta_ads', industry: 'ecommerce', campaignType: 'social', metric: 'ctr', value: 1.88, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'ecommerce', campaignType: 'social', metric: 'cpc', value: 0.59, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Sports & Recreation
  { market: 'global_us', platform: 'meta_ads', industry: 'sports-recreation', campaignType: 'social', metric: 'ctr', value: 1.77, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'sports-recreation', campaignType: 'social', metric: 'cpc', value: 0.59, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Travel
  { market: 'global_us', platform: 'meta_ads', industry: 'travel', campaignType: 'social', metric: 'ctr', value: 2.28, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'travel', campaignType: 'social', metric: 'cpc', value: 0.42, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // All industries (report-wide figure)
  { market: 'global_us', platform: 'meta_ads', industry: 'other', campaignType: 'social', metric: 'ctr', value: 1.93, currency: null, sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'other', campaignType: 'social', metric: 'cpc', value: 0.6, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-traffic', confidence: 'verified', datasetVersion: DATASET_VERSION },

/* ── Meta Ads · global_us · LEADS objective · LocaliQ/WordStream 2026 ───
 * 452 US Facebook leads campaigns, 1 Apr 2025 – 30 Jun 2026 (the source
 * prints "2028" here; see BENCHMARK_SOURCES.md), medians, USD, 14
 * categories. Only conversionRate and cpa are seeded from this sample:
 * its CTR/CPC were read and are recorded in BENCHMARK_SOURCES.md, but
 * seeding them would collide with the traffic-objective rows, because
 * CampaignType cannot distinguish a Meta traffic from a leads objective.
 * ──────────────────────────────────────────────────────────────────── */
  // Arts & Entertainment
  { market: 'global_us', platform: 'meta_ads', industry: 'arts-entertainment', campaignType: 'social', metric: 'conversionRate', value: 15.31, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'arts-entertainment', campaignType: 'social', metric: 'cpa', value: 14.59, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Automotive — For Sale
  { market: 'global_us', platform: 'meta_ads', industry: 'automotive-for-sale', campaignType: 'social', metric: 'conversionRate', value: 4.15, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'automotive-for-sale', campaignType: 'social', metric: 'cpa', value: 35.52, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Beauty & Personal Care
  { market: 'global_us', platform: 'meta_ads', industry: 'beauty-personal-care', campaignType: 'social', metric: 'conversionRate', value: 5.63, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'beauty-personal-care', campaignType: 'social', metric: 'cpa', value: 50.91, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Career & Employment
  { market: 'global_us', platform: 'meta_ads', industry: 'career-employment', campaignType: 'social', metric: 'conversionRate', value: 5.38, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'career-employment', campaignType: 'social', metric: 'cpa', value: 12.3, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Dentists & Dental Services
  { market: 'global_us', platform: 'meta_ads', industry: 'dental', campaignType: 'social', metric: 'conversionRate', value: 6.07, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'dental', campaignType: 'social', metric: 'cpa', value: 61.56, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Education & Instruction
  { market: 'global_us', platform: 'meta_ads', industry: 'education', campaignType: 'social', metric: 'conversionRate', value: 15.87, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'education', campaignType: 'social', metric: 'cpa', value: 26.31, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Furniture
  { market: 'global_us', platform: 'meta_ads', industry: 'furniture', campaignType: 'social', metric: 'conversionRate', value: 5.66, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'furniture', campaignType: 'social', metric: 'cpa', value: 39.25, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Health & Fitness
  { market: 'global_us', platform: 'meta_ads', industry: 'health-fitness', campaignType: 'social', metric: 'conversionRate', value: 7.98, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'health-fitness', campaignType: 'social', metric: 'cpa', value: 27.11, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Home & Home Improvement
  { market: 'global_us', platform: 'meta_ads', industry: 'home-services', campaignType: 'social', metric: 'conversionRate', value: 5.32, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'home-services', campaignType: 'social', metric: 'cpa', value: 42.95, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Industrial & Commercial
  { market: 'global_us', platform: 'meta_ads', industry: 'industrial-commercial', campaignType: 'social', metric: 'conversionRate', value: 4.5, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'industrial-commercial', campaignType: 'social', metric: 'cpa', value: 35.87, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Personal Services
  { market: 'global_us', platform: 'meta_ads', industry: 'personal-services', campaignType: 'social', metric: 'conversionRate', value: 6.61, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'personal-services', campaignType: 'social', metric: 'cpa', value: 38.09, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Physicians & Surgeons
  { market: 'global_us', platform: 'meta_ads', industry: 'healthcare', campaignType: 'social', metric: 'conversionRate', value: 6.41, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'healthcare', campaignType: 'social', metric: 'cpa', value: 32.14, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Real Estate
  { market: 'global_us', platform: 'meta_ads', industry: 'real-estate', campaignType: 'social', metric: 'conversionRate', value: 9.95, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'real-estate', campaignType: 'social', metric: 'cpa', value: 13.74, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // Sports & Recreation
  { market: 'global_us', platform: 'meta_ads', industry: 'sports-recreation', campaignType: 'social', metric: 'conversionRate', value: 6.75, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'sports-recreation', campaignType: 'social', metric: 'cpa', value: 15.49, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  // All industries (report-wide figure)
  { market: 'global_us', platform: 'meta_ads', industry: 'other', campaignType: 'social', metric: 'conversionRate', value: 8.54, currency: null, sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  { market: 'global_us', platform: 'meta_ads', industry: 'other', campaignType: 'social', metric: 'cpa', value: 27.39, currency: 'USD', sourceId: 'localiq-facebook-ads-2026-leads', confidence: 'verified', datasetVersion: DATASET_VERSION },
  /* ── Pakistan · google_ads and meta_ads ───────────────────────────────
   * EMPTY, deliberately. Nothing found for either platform met the bar: the
   * one source with a disclosed method (Adbenchly, registered as
   * `insufficient`) states on its own page that its Pakistan figures are a
   * "modeled aggregate ... NOT raw measured data"; every other result was an
   * agency post with no sample, no period and no method, and the published
   * ranges are irreconcilable (PKR 5 to PKR 825 for the same metric).
   * DataReportal's Digital 2026 Pakistan — the most rigorous Pakistan digital
   * dataset found — publishes audience reach only and no ad costs at all.
   *
   * A Pakistan record cannot be written without inventing a value, so none is.
   * `findBenchmark` returns null and `diagnoseMiss` reports
   * `no_benchmark_for_market`, which is the truth. See BENCHMARK_SOURCES.md
   * § Pakistan for every query run and every page read.
   * ─────────────────────────────────────────────────────────────────── */
];
