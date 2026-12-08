/**
 * The source register. RESEARCH-AGENT-OWNED.
 *
 * One entry per dataset a record can be traced to, plus entries for sources we
 * examined and REFUSED — those carry `confidence: 'insufficient'` and are
 * referenced by no record. They are here so that "we looked and found nothing
 * usable" is a visible fact in the codebase rather than an absence.
 *
 * Verification status for every entry, including the ones that did not make
 * it into this file at all, is in BENCHMARK_SOURCES.md at the repo root.
 *
 * Note on what is NOT here: Databox's Google Ads benchmarks and Metricool's
 * Social Ads Report 2026 were both read in full and both publish real figures,
 * but neither states the market its data was collected in. `Market` offers
 * only `global_us` and `pakistan`; filing an unstated-geography dataset under
 * `global_us` would be precisely the mislabelling contracts/audit.ts warns
 * against. They are documented in BENCHMARK_SOURCES.md instead.
 */

import type { BenchmarkSource } from '../contracts/audit';

export const BENCHMARK_SOURCES: BenchmarkSource[] = [
  {
    id: 'wordstream-google-ads-2026',
    name: 'WordStream by LocaliQ — Google Ads Benchmarks 2026',
    url: 'https://www.wordstream.com/blog/2026-google-ads-benchmarks',
    publishedAt: '2026-09-16',
    collectionPeriod: '2025-04-01 to 2026-03-31',
    methodology:
      'Median of 13,474 US-based search advertising campaigns across 23 business categories; ' +
      'minimum 52 unique active campaigns per subcategory. The report calls its figures ' +
      '"averages" but states verbatim: "“Averages” are technically median figures to ' +
      'account for outliers." All values USD.',
    sampleSize: 13474,
    market: 'global_us',
    platform: 'google_ads',
    confidence: 'verified',
    notes:
      'Figures read in full from a Wayback Machine capture (2026-11-25); wordstream.com returns ' +
      'HTTP 403 to automated fetches although its robots.txt allows ClaudeBot. ' +
      'CAVEAT: the sample is "search advertising campaigns" and the report repeatedly says ' +
      '"Google and Microsoft Ads", so Microsoft Advertising search campaigns are blended in — ' +
      'these are not Google-only figures. Two prose/table discrepancies were found and the ' +
      'TABLE value was used in both cases (Travel CTR: table 9.32%, prose 9.82%). ' +
      'Originally published 2026-05-18; last updated 2026-09-16.',
  },
  {
    id: 'wordstream-google-ads-2025',
    name: 'WordStream by LocaliQ — Google Ads Benchmarks 2025',
    url: 'https://www.wordstream.com/blog/2025-google-ads-benchmarks',
    publishedAt: '2025-05-19',
    collectionPeriod: '2024-04-01 to 2025-03-31',
    methodology:
      'Median of 16,446 US-based search advertising campaigns; minimum 64 unique active ' +
      'campaigns per category. Same verbatim statement as the 2026 edition: "“Averages” ' +
      'are technically median figures to account for outliers." All values USD.',
    sampleSize: 16446,
    market: 'global_us',
    platform: 'google_ads',
    confidence: 'verified',
    notes:
      'Registered as corroboration, NOT seeded: superseded by the 2026 edition, and seeding ' +
      'both years would put two records on the same market/platform/industry/metric key. ' +
      'Read from a Wayback capture (2026-12-02). Its value is that it confirms the ' +
      'median-not-mean methodology statement is stable year over year rather than a one-off.',
  },
  {
    id: 'localiq-facebook-ads-2026-traffic',
    name: 'WordStream by LocaliQ — Facebook Ads Benchmarks 2026 (traffic objective)',
    url: 'https://www.wordstream.com/blog/facebook-ads-benchmarks-2026',
    publishedAt: '2026-09-14',
    collectionPeriod: '2025-04-01 to 2026-06-30',
    methodology:
      'Median of 1,377 US Facebook campaigns using the TRAFFIC objective, across 22 business ' +
      'categories; minimum 11 unique active campaigns per subcategory. Verbatim: "For both ' +
      'objectives, “averages” are technically median figures to account for outliers. ' +
      'All currency values are posted in USD." Publishes CTR and CPC only.',
    sampleSize: 1377,
    market: 'global_us',
    platform: 'meta_ads',
    confidence: 'verified',
    notes:
      'Separate dataset from the Google report — different auction, different intent, different ' +
      'metric definitions. No Google figure was reused here. Read from a Wayback capture ' +
      '(2026-10-14). Source-quality note: the methodology paragraph describes these Facebook ' +
      'campaigns as "search advertising campaigns", which is a copy-paste error from the Google ' +
      'report; the body of the report is unambiguously about Meta. Prose/table discrepancy on ' +
      'Arts & Entertainment CTR (table 2.71%, prose 2.72%) — table value used. ' +
      'Publishes no CPM and no ROAS.',
  },
  {
    id: 'localiq-facebook-ads-2026-leads',
    name: 'WordStream by LocaliQ — Facebook Ads Benchmarks 2026 (leads objective)',
    url: 'https://www.wordstream.com/blog/facebook-ads-benchmarks-2026',
    publishedAt: '2026-09-14',
    collectionPeriod: '2025-04-01 to 2026-06-30',
    methodology:
      'Median of 452 US Facebook campaigns using the LEADS objective, across 14 business ' +
      'categories; minimum 4 unique active campaigns per subcategory. Medians, USD, same ' +
      'verbatim statement as the traffic sample. Publishes CTR, CPC, conversion rate and ' +
      'cost per lead.',
    sampleSize: 452,
    market: 'global_us',
    platform: 'meta_ads',
    confidence: 'verified',
    notes:
      'Registered separately from the traffic sample because the sample, the category list and ' +
      'the minimum-per-category threshold all differ. Only conversionRate and cpa are seeded ' +
      'from it; its CTR and CPC were read and are tabulated in BENCHMARK_SOURCES.md but not ' +
      'seeded, because CampaignType has no value that distinguishes a Meta leads objective from ' +
      'a traffic objective and both would land on the same key. ' +
      'DATE DEFECT IN SOURCE: the page states the leads window ends "June 30, 2028", which is ' +
      'in the future and inconsistent with the traffic sample and the publication date; it is ' +
      'recorded here as 2026-06-30, matching the traffic sample. The figures themselves were ' +
      'read as published. Small sample: 452 campaigns over 14 categories, as few as 4 per ' +
      'category, so treat category-level figures as thin even though the method is sound.',
  },
  {
    id: 'adbenchly-pakistan-2026',
    name: 'Adbenchly — Google Ads Cost in Pakistan (2026)',
    url: 'https://adbenchly.com/country/pakistan/',
    publishedAt: '2026-07-05',
    collectionPeriod: 'Not stated. Page is labelled "(June 2026)" and "Current as of 2026"; no data window is given.',
    methodology:
      'REJECTED — not measured data. The page states verbatim: "Country figures are a modeled ' +
      'aggregate (cross-industry baseline × per-country × per-industry multipliers), not ' +
      'raw measured data", repeated in its footer as "MODELED aggregate ... NOT raw measured ' +
      'data", and advises "Treat as directional and validate against your own account." No ' +
      'sample size of any kind is disclosed: no accounts, no campaigns, no impressions, no spend.',
    sampleSize: null,
    market: 'pakistan',
    platform: 'google_ads',
    confidence: 'insufficient',
    notes:
      'Registered to record that we looked, not to be used. Referenced by NO record, and ' +
      'matching.ts filters `insufficient` out regardless. Its Pakistan figures (CPC PKR 42, ' +
      'CPM PKR 1,590, CTR 3.79%, CVR 2.64%, CPA PKR 1,589, ROAS 2.25x across 38 industries) are ' +
      'arithmetic output from global multipliers, not observations of Pakistani advertisers; ' +
      'seeding them would manufacture a Pakistan benchmark that does not exist. The page even ' +
      'concedes its own origin: "WordStream’s country CPC page is an image (unscrapeable); ' +
      'this is the best structured country source."',
  },
];
