# XpertPPC Benchmark Engine — Complete Technical & Data Blueprint

**Recommended stack:** Node.js 22+ / TypeScript / Express.js / MongoDB  
**Scope:** Benchmark data acquisition, ingestion, normalization, statistics, comparison, scoring, recommendations, validation, and future ML.

---

## 1. Product goal

Build a benchmark engine that answers:

1. How is this campaign performing?
2. How does it compare with genuinely comparable campaigns?
3. Which metrics are materially better or worse?
4. How reliable is the comparison?
5. What should the advertiser investigate or improve next?
6. What evidence supports that recommendation?

A benchmark is not merely a number. Every published benchmark must have provenance:

- Platform and channel (e.g. Google Ads Search)
- Industry / vertical
- Geography
- Campaign type
- Device or other segmentation, if applicable
- Measurement period
- Metric definition
- Sample size and sample unit
- Statistical summary (median, percentiles, etc.)
- Source and source version
- Data-quality and confidence status
- Currency, where monetary metrics are involved

Do not label an estimate as an industry benchmark if its source, population, or methodology is unknown.

## 2. Core principles

1. **Separate observed customer metrics from external benchmark metrics.**
2. **Keep raw source data immutable.** Normalize into separate records.
3. **Never mix incompatible populations.** Search and Display, different geographies, or different conversion definitions may not be comparable.
4. **Use a clear statistical unit.** Decide whether one sample is a campaign-period, account-period, or source-published aggregate.
5. **Do not confuse pooled ratios with the median campaign ratio.**
6. **Show sample size, source, period, and confidence.**
7. **Do not manufacture Pakistan benchmarks from US data.**
8. **Do not train ML for arithmetic or deterministic comparisons.**
9. **Recommendations must be actionable, conditional, and supported by evidence.**
10. **Do not automatically change customers' ad accounts in the first version.**

## 3. Recommended architecture

```text
External sources
  ├── Google Ads API (authorized customer accounts)
  ├── Customer CSV imports
  ├── Published benchmark reports (manual, licensed ingestion)
  └── Research datasets (development / validation only)
          |
          v
Ingestion adapters
          |
          v
Immutable raw records + import/source metadata
          |
          v
Validation and normalization
          |
          v
Canonical campaign-period observations
          |
          +----------------------+
          |                      |
          v                      v
Customer performance       Benchmark population
aggregation                 and cohort builder
          |                      |
          +----------+-----------+
                     |
                     v
              Benchmark engine
              ├── Cohort matching
              ├── Statistical summaries
              ├── Performance gaps
              ├── Confidence assessment
              ├── Scoring
              └── Recommendation rules
                     |
                     v
              Versioned reports / API
```

Keep the calculation engine independent of Express, MongoDB, Google Ads, and CSV parsing. It should accept typed input objects and return typed results. This makes it straightforward to test and reuse.

## 4. What data to collect

### 4.1 Campaign identity and dimensions

At minimum, collect:

- Source platform
- Customer/account ID (internal pseudonymous ID in analytics tables)
- Campaign ID
- Campaign name (avoid using it as the industry classifier)
- Campaign status
- Campaign type / advertising channel type
- Industry and industry classification source
- Country / market targeted
- Currency code
- Account timezone
- Start and end dates
- Device, if available
- Network, if available
- Bidding strategy (useful context, not necessarily a cohort dimension at first)
- Objective / conversion goal where available

### 4.2 Performance fields

Collect the source values needed to reproduce metrics:

- Impressions
- Clicks
- Cost (store exact source value and currency)
- Conversions
- Conversion value
- All conversions, if relevant and clearly distinguished
- Interactions and interaction types where needed for non-search campaign types
- Date / reporting period
- Search impression share or other diagnostic metrics only where relevant and available

For Google Ads, common reporting fields include campaign attributes, metrics, and segments. Google Ads reporting uses GAQL and supports streaming or paginated searches. See the official reporting guide:
https://developers.google.com/google-ads/api/docs/reporting/overview

### 4.3 Conversion definitions are critical

A Google Ads conversion is a configured conversion action, not necessarily a sale, qualified lead, or unique customer. Store conversion action context and avoid silently calling all conversions “leads.”

Keep distinct concepts:
- Google Ads conversions
- All conversions
- Qualified leads (only if the advertiser supplies or integrates this data)
- Purchases / revenue (only where actually tracked)
- Cost per conversion
- Cost per qualified lead (only when qualified-lead counts exist)

Never report CPL unless you know that the denominator is leads.

## 5. Data sources and acquisition strategy

### 5.1 Google Ads API

Use the Google Ads API only after the customer authorizes access. A normal SaaS integration generally uses OAuth consent and refresh-token handling. Never ask customers for their Google password.

The API supports reporting across campaigns, ad groups, keywords, search terms, and other resources. GAQL is the query language. Official docs:
- Reporting overview: https://developers.google.com/google-ads/api/docs/reporting/overview
- Segmentation: https://developers.google.com/google-ads/api/docs/reporting/segmentation
- Date ranges: https://developers.google.com/google-ads/api/docs/query/date-ranges
- Field reference: https://developers.google.com/google-ads/api/fields/v26/overview

**Historical data limits:** current documentation says daily/weekly/hourly granularity has a lookback of up to 37 months, while monthly/quarterly/yearly or unsegmented queries can reach up to 11 years subject to date-boundary and query rules. Verify the applicable API version and documentation when implementing. Do not promise that every field or resource has identical history availability.

Use date-scoped incremental synchronization:
- Initial import: an appropriate permitted historical period.
- Regular sync: recent days, because recent metrics can be adjusted.
- Periodic reconciliation: re-fetch a rolling window.
- Store sync cursor, request period, API version, and errors.
- Make ingestion idempotent using account + campaign + date + segment keys.

Google lists `google-ads-api` as a community-maintained Node.js library, not an officially supported Google client library. Evaluate it carefully, pin versions, test against the API version, and consider calling the official REST API directly if library maintenance becomes a concern.

Useful Node client:
https://github.com/Opteo/google-ads-api

Official client library status:
https://developers.google.com/google-ads/api/docs/client-libs

### 5.2 Public benchmark reports

Create a manual, auditable import process for published reports. Do not rely on fragile scraping or copy data from a report without checking rights.

For each imported metric, store:
- Publisher
- Report title and URL
- Publication date
- Data collection period
- Geography
- Platform and campaign type
- Industry label as published
- Metric name and definition
- Value and unit
- Whether the value is mean, median, range, or percentile
- Currency
- Methodology notes
- Licence / permission notes
- Date imported and reviewer

Example: WordStream/LocaliQ's 2026 report says it analyzed more than 13,000 US-based search campaigns across 23 industries from April 2025 to March 2026, publishing CTR, CPC, conversion-rate, and cost-per-lead benchmarks. Its public aggregate values are useful references, but do not assume raw campaign rows are available. Source:
https://www.wordstream.com/blog/2026-google-ads-benchmarks

### 5.3 Kaggle and research datasets

Use Kaggle to test ingestion, cleaning, data types, and prototype models. Do not assume a dataset is representative simply because it contains advertising columns.

For each dataset inspect:
- Original source and collection process
- Real, synthetic, or simulated status
- Licence and redistribution rights
- Date range and freshness
- Country / geography
- Platform and campaign type
- Whether each row is a campaign, user, impression, click, or synthetic example
- Metric definitions
- Missing values, duplicates, and class imbalance
- Whether it contains leakage or target fields unavailable at prediction time

Search pages:
- https://www.kaggle.com/datasets?search=google+ads+campaign+performance
- https://www.kaggle.com/datasets?search=digital+marketing+campaign
- https://www.kaggle.com/datasets?search=advertising+CTR+conversion

A potentially useful published-benchmark compilation to audit:
https://github.com/ivitskiy/google-ads-benchmark-2026

Audit its source provenance and licence field-by-field before use. A compilation of published aggregates is not equivalent to raw campaign-level observations and must not be treated as such for statistical sample-size calculations.

### 5.4 Customer CSV uploads

CSV is an excellent first ingestion route. Define a template and mapping interface. Require at least:
- Reporting date or period
- Campaign name or stable ID
- Campaign type
- Impressions
- Clicks
- Cost
- Currency
- Conversions (if available)
- Industry / market context (or ask user to classify it)

Allow optional fields. Validate totals, dates, units, and duplicate rows. Record original file checksum, mapping choices, uploader consent, and import ID.

### 5.5 First-party benchmark data

Over time, permissioned customer data should become the strongest source. Before adding a customer account to pooled benchmarks:
- Explain the intended aggregation and use.
- Obtain explicit, appropriate permission.
- Use pseudonymous IDs and access controls.
- Remove direct identifiers and campaign names from pooled analytics.
- Set minimum cohort sizes.
- Prevent reverse identification from narrow combinations.
- Honour opt-out and deletion requests.
- Document retention and processing policies.
- Review applicable laws, contracts, Google Ads API terms, and platform policies.

Do not assume that connecting an account automatically grants permission to reuse its data for cross-customer benchmarking.

## 6. Canonical data model

Keep raw ingestion and normalized analytics separate.

### 6.1 Suggested MongoDB collections

#### `data_sources`
```ts
{
  _id: ObjectId,
  sourceType: "google_ads" | "csv" | "published_report" | "research_dataset",
  name: string,
  publisher?: string,
  sourceUrl?: string,
  licence?: string,
  methodology?: string,
  collectedAt: Date,
  version: string,
  status: "active" | "deprecated" | "under_review"
}
```

#### `raw_imports`
```ts
{
  _id: ObjectId,
  sourceId: ObjectId,
  customerId?: ObjectId,
  externalAccountId?: string,
  importType: "api_sync" | "csv_upload" | "benchmark_import",
  periodStart?: Date,
  periodEnd?: Date,
  fileHash?: string,
  rawStorageRef?: string,
  status: "queued" | "processing" | "completed" | "failed",
  rowCount?: number,
  errorSummary?: string,
  createdAt: Date
}
```

Store large raw files in object storage where appropriate, not as huge MongoDB documents.

#### `campaign_observations`
One canonical row per campaign and reporting period at a chosen granularity.
```ts
{
  _id: ObjectId,
  sourceId: ObjectId,
  importId: ObjectId,
  customerId?: ObjectId,          // access-controlled
  accountKey: string,             // pseudonymous in analytics
  campaignKey: string,
  periodStart: Date,
  periodEnd: Date,
  periodGranularity: "day" | "week" | "month",
  platform: "google_ads",
  channel: "search" | "display" | "video" | "shopping" | "performance_max" | "other",
  industryCode?: string,
  industrySource?: string,
  countryCode?: string,
  currencyCode: string,
  timezone: string,
  device?: string,
  network?: string,
  impressions: number,
  clicks: number,
  cost: number,
  conversions: number,
  conversionValue?: number,
  conversionDefinition?: string,
  qualityFlags: string[],
  normalizedAt: Date
}
```

#### `benchmark_observations`
Use this only for observations that can legitimately be treated as samples. Do not put a publisher's one industry average into this collection and pretend it is thousands of samples.
```ts
{
  _id: ObjectId,
  sourceId: ObjectId,
  sampleKey: string,
  cohortDimensions: {
    platform: string,
    channel: string,
    industryCode?: string,
    countryCode?: string,
    device?: string,
    periodStart: Date,
    periodEnd: Date
  },
  sampleUnit: "campaign_period" | "account_period" | "published_aggregate",
  metrics: {
    impressions?: number,
    clicks?: number,
    cost?: number,
    conversions?: number,
    ctr?: number,
    cpc?: number,
    conversionRate?: number,
    costPerConversion?: number
  },
  statisticType: "raw_observation" | "mean" | "median" | "p25" | "p75" | "range",
  sampleCount?: number,
  currencyCode?: string,
  provenanceNotes: string[]
}
```

#### `benchmark_cohorts`
Stores versioned precomputed benchmark summaries.
```ts
{
  _id: ObjectId,
  cohortKey: string,
  version: number,
  dimensions: object,
  periodStart: Date,
  periodEnd: Date,
  sourceIds: ObjectId[],
  sampleUnit: string,
  sampleCount: number,
  metrics: {
    ctr?: { p25?: number, median?: number, p75?: number },
    cpc?: { p25?: number, median?: number, p75?: number },
    conversionRate?: { p25?: number, median?: number, p75?: number },
    costPerConversion?: { p25?: number, median?: number, p75?: number }
  },
  currencyCode?: string,
  confidence: "high" | "medium" | "low" | "insufficient",
  methodologyVersion: string,
  generatedAt: Date,
  status: "draft" | "published" | "retired"
}
```

#### `benchmark_reports`
Store the exact benchmark version and rules used for each customer report, so a report remains explainable after benchmarks change.

#### `recommendation_rules` and `recommendation_events`
Version the rule catalogue, record which rules fired, inputs, evidence, severity, and whether the recommendation was dismissed or acted upon.

### 6.2 Indexes

Examples:
- `campaign_observations`: unique compound index on `sourceId + accountKey + campaignKey + periodStart + periodGranularity + dimensions`.
- `benchmark_cohorts`: unique index on `cohortKey + version`.
- `raw_imports`: index on `status + createdAt`.
- `benchmark_observations`: index on cohort dimensions and period.
- `benchmark_reports`: index on customer and created date.

Design indexes around actual queries. Avoid unbounded arrays and giant documents.

## 7. Normalization and data quality

Create a strict pipeline:

1. **Parse:** read CSV/API response into source-specific objects.
2. **Validate:** check required fields, types, date range, nonnegative counts, currency, and dimensions.
3. **Map:** translate platform-specific names into canonical fields.
4. **Normalize units:** currency, micros, percentages, dates, and timezone.
5. **Deduplicate:** stable idempotency key.
6. **Flag anomalies:** impossible values, suspicious zeros, partial periods, missing metadata.
7. **Persist:** store canonical observations and source lineage.
8. **Reconcile:** compare fetched totals with source totals when available.

Keep both original values and normalized values if conversion or transformation is applied.

### Important examples

- Google Ads cost may be returned in micros. Convert using the documented unit, not an assumption. Store the original source value and the normalized currency amount.
- CTR may arrive as a fraction or percentage depending on source. Standardize to a documented representation, e.g. fraction `0.052`, and format as `5.2%` in UI.
- Normalize currency only when you have a defensible exchange-rate source and timestamp. Otherwise compare monetary metrics only within the same currency.
- Respect account timezone when constructing date windows.
- Do not compare partial current-day data with completed full days.
- Preserve conversion definitions and attribution context.

## 8. Metric definitions and formulas

Store base counts and calculate derived metrics from those counts.

| Metric | Formula | Direction usually preferred |
|---|---|---|
| CTR | clicks / impressions | Higher, subject to context |
| CPC | cost / clicks | Lower, subject to quality |
| Conversion rate | platform-defined conversions / eligible interactions or clicks according to the platform's metric definition | Higher |
| Cost per conversion | cost / conversions | Lower |
| ROAS | conversion value / cost | Higher, when values are meaningful |
| Impression share | source-defined impression share | Context-dependent |

For standard Search examples:
```ts
const ctr = impressions > 0 ? clicks / impressions : null;
const cpc = clicks > 0 ? cost / clicks : null;
const costPerConversion = conversions > 0 ? cost / conversions : null;
```

**Do not assume every platform's conversion-rate denominator is clicks.** Use the platform's own definition and store the definition/version.

### Aggregation trap

Pooled CTR:
```text
sum(clicks) / sum(impressions)
```

Median campaign CTR:
```text
median(clicks_i / impressions_i for each campaign i)
```

These answer different questions. A large campaign can dominate pooled CTR. A campaign-level median describes the middle campaign. Decide which one your benchmark means and label it correctly.

For a benchmark product, publish at least:
- Median of campaign-level metric values
- 25th percentile
- 75th percentile
- Number of eligible samples
- Optional pooled aggregate as a separate statistic

Do not average campaign CPC values without considering how the benchmark is defined. Store base values so the metric can be recomputed.

### Zero and missing data

- Zero impressions: CTR is undefined, not 0%.
- Zero clicks: CPC is undefined, not 0.
- Zero conversions: cost per conversion is undefined, not 0.
- Missing conversion tracking: mark unavailable; do not infer zero.
- Very small denominators: flag as unstable and avoid strong conclusions.

## 9. Cohort design and benchmark matching

This is one of the most important parts of the engine.

A customer's campaign should be compared to campaigns with similar conditions.

### 9.1 Dimensions to consider

Initial dimensions:
- Platform: Google Ads
- Channel: Search
- Industry
- Country / geography
- Time window
- Currency for monetary metrics

Later, if there is enough data:
- Device
- Campaign subtype
- Business model
- B2B / B2C
- Local service / ecommerce / SaaS
- Brand vs non-brand
- Objective / conversion goal

Do not create hundreds of tiny cohorts. Every extra dimension reduces sample size.

### 9.2 Matching hierarchy

Use a transparent fallback hierarchy, for example:

1. Exact: platform + Search + industry + country + recent period.
2. Broader geography: platform + Search + industry + region.
3. Industry global: platform + Search + industry + global.
4. Channel-wide geography: platform + Search + country.
5. Overall Search reference: platform + Search + broader population.
6. No suitable benchmark: report that there is insufficient comparable data.

Only use a fallback when its population is still meaningfully comparable. Do not silently compare Pakistan campaigns to US benchmarks and present them as local peers.

Return the match level and a reason:
```ts
{
  matchLevel: "industry_country",
  matchedDimensions: ["platform", "channel", "industry", "country"],
  relaxedDimensions: ["device"],
  explanation: "No sufficiently large device-specific cohort was available."
}
```

### 9.3 Minimum cohort size

Set policy thresholds and validate them with data. An initial conservative product policy might be:
- Fewer than 10 independent eligible samples: insufficient for a published cohort.
- 10–29: low confidence / exploratory only.
- 30–99: medium confidence if coverage and quality are good.
- 100+: potentially higher confidence, subject to representativeness and variance.

These are proposed engineering thresholds, not universal statistical laws. A large sample can still be biased or non-independent. For privacy, use separate minimum aggregation thresholds and disclosure controls.

## 10. Statistical benchmark generation

For each eligible cohort and metric:
1. Filter invalid observations.
2. Apply documented outlier handling (do not silently delete legitimate high/low performers).
3. Calculate p25, median, p75.
4. Calculate sample count and time coverage.
5. Calculate dispersion / stability (e.g. IQR).
6. Record source coverage and missingness.
7. Assign confidence.
8. Save a versioned cohort.

Median and interquartile range are robust to skewed campaign metrics. CPC and cost per conversion are often skewed, so median is generally more interpretable than a simple mean.

Outlier policy options:
- Keep all valid observations and use median/IQR.
- Winsorize only for a separately labelled analysis, with documented cutoffs.
- Exclude only demonstrably invalid records, with a reason code.

Never remove a campaign just because its performance is poor.

### Confidence is not just sample count

Confidence should consider:
- Number of independent accounts and campaigns
- Date coverage / freshness
- Geographic and industry match
- Source quality
- Data completeness
- Metric definition consistency
- Variability within the cohort
- Whether samples are dominated by one account or source

A useful initial confidence score can be rule-based, with component explanations. Avoid presenting it as a statistically calibrated probability unless it has been calibrated.

## 11. Customer comparison and scoring

For each customer metric:
- Show customer value.
- Show benchmark median and p25–p75 range.
- Show absolute difference.
- Show percentage difference when denominator is meaningful.
- Show whether higher or lower is desirable.
- Show match quality and confidence.
- Show sample count, period, and source.

Example:
```ts
{
  metric: "ctr",
  customerValue: 0.032,
  benchmark: { p25: 0.038, median: 0.051, p75: 0.067 },
  differenceFromMedian: -0.019,
  relativeDifference: -0.3725,
  direction: "below_benchmark",
  matchLevel: "industry_country",
  sampleCount: 84,
  confidence: "medium"
}
```

### Don't create one misleading score too early

A single 0–100 grade can hide trade-offs. A low CPC is not always good if conversion quality is poor. A high CTR is not always good if irrelevant clicks increase.

Start with metric-specific status:
- Better than peer range
- Within peer range
- Worse than peer range
- Insufficient data

If a composite score is later required:
- Define the goal and weights explicitly.
- Normalize each metric using cohort distributions.
- Reverse direction for cost metrics.
- Handle missing metrics without silently assigning zero.
- Show the component scores and weights.
- Avoid claiming the score predicts business success.

## 12. Recommendation engine

Start with a deterministic rule engine, not an LLM.

### 12.1 Rule structure

```ts
type RecommendationRule = {
  id: string;
  version: number;
  metric: string;
  condition: object;
  severity: "info" | "low" | "medium" | "high";
  title: string;
  explanationTemplate: string;
  actions: string[];
  requiredEvidence: string[];
  exclusions: string[];
};
```

Each recommendation should include:
- Finding
- Evidence and customer values
- Benchmark and match quality
- Why it matters
- Possible causes (labelled as hypotheses)
- Specific next steps
- What to measure after making a change
- Confidence / limitations

### 12.2 Example rules

**Low CTR**
- Condition: CTR below cohort p25, enough impressions, valid Search cohort.
- Investigate: search-term relevance, ad-to-keyword alignment, ad assets, location targeting, brand/non-brand mix.
- Do not immediately tell the customer to increase bids.

**High CPC**
- Condition: CPC above cohort p75.
- Investigate: keyword competition, match types, Quality Score components where available, device/geography mix, bidding strategy, auction insights if accessible.
- Avoid assuming high CPC is always bad; high-value conversions may justify it.

**Low conversion rate**
- Condition: conversion rate below cohort p25 and sufficient eligible interactions.
- Investigate: conversion tracking, landing page, offer, page speed, form friction, search intent, mobile experience.
- First check whether conversion tracking is configured correctly.

**High cost per conversion**
- Condition: cost per conversion above cohort p75 and conversions are sufficiently numerous.
- Investigate both cost drivers and conversion-rate drivers.
- If conversion count is zero, report insufficient denominator rather than infinite/zero CPA.

**Strong CTR but weak conversion rate**
- Potential mismatch between ad promise, search intent, and landing page.
- Inspect search terms, ad copy, and landing page consistency.

**Strong conversion rate but high CPA**
- Examine CPC and traffic volume; test whether higher-intent keywords or targeting are driving expensive conversions.
- Do not recommend reducing spend without business value and budget context.

### 12.3 Recommendation guardrails

- Never claim causation from correlation.
- Phrase possible causes as hypotheses.
- Do not recommend changes based on a tiny sample.
- Check tracking health before optimization advice.
- Consider business goals and conversion value.
- Avoid contradictory recommendations.
- Deduplicate similar findings.
- Prioritize by expected impact, confidence, and effort.
- Keep recommendations read-only in the MVP.
- Log rule version and evidence so every recommendation is reproducible.

### 12.4 Optional LLM layer

After rules work reliably, an LLM can turn structured findings into clear language. It should not invent benchmark values, diagnose without evidence, or calculate metrics itself.

Pass the model:
- Structured metric comparisons
- Rule IDs and explanations
- Relevant campaign context
- Explicit constraints and caveats

Require structured output and validate it. Every generated statement must be traceable to supplied evidence. If the LLM is unavailable, deterministic recommendations still work.

## 13. Machine learning: what to train and when

### First: do not train a model for benchmark calculations

CTR, CPC, percentiles, cohort matching, and metric gaps are deterministic statistical tasks. ML would add complexity without improving correctness.

### Possible future ML tasks

| Task | Potential model | Data needed |
|---|---|---|
| Conversion / lead prediction | Logistic regression, gradient boosting | Historical campaign/ad group features and outcome labels |
| CPA or conversion-value forecasting | Regression / time-series models | Sufficient time-series history and stable definitions |
| Anomaly detection | Robust z-score, Isolation Forest | Enough historical observations per entity |
| Campaign clustering | K-means / hierarchical clustering | Meaningful numeric features and scaled dimensions |
| Recommendation ranking | Learning-to-rank / classification | Recommendation exposure, action, and outcome labels |

### Training workflow

1. Define one business problem and target variable.
2. Collect permissioned historical data.
3. Create a data dictionary and label definitions.
4. Remove identifiers and leakage-prone fields.
5. Split data by time, not random rows alone, to avoid future information leaking into training.
6. Keep accounts separated across train/test where possible to test generalization.
7. Establish a simple baseline model.
8. Train and tune a candidate model.
9. Evaluate on held-out data using suitable metrics.
10. Check calibration, segment performance, drift, and bias.
11. Compare against the baseline and a rule-based alternative.
12. Deploy only if it materially improves the use case.
13. Monitor performance and retrain only with a documented process.

For example, predicting conversion probability requires labelled outcomes and features known before the conversion. A CSV with a `converted` column is not automatically suitable; inspect how the label was produced and whether features leak the outcome.

### Node.js ML options

- `ml-random-forest` or other maintained JS libraries: evaluate maturity before production.
- `onnxruntime-node`: run a model exported from another framework.
- A separate Python training pipeline can be used later while Express remains the main API.
- For a serious ML lifecycle, Python's scikit-learn / XGBoost ecosystem is broader. That does not mean the benchmark engine itself needs to move to Python.

Do not add an ML microservice until a defined model is justified.

## 14. Node.js implementation stack

Recommended:
- Node.js 22+
- TypeScript
- Express.js
- MongoDB + Mongoose
- Zod for input validation
- `simple-statistics` for descriptive statistics
- `csv-parse` for CSV ingestion
- `decimal.js` where monetary precision / decimal arithmetic needs explicit handling
- Vitest for unit/integration tests
- Pino for structured logging
- BullMQ + Redis only when background jobs and retries are needed
- OpenAPI for API contracts

Useful repositories:
- Google Ads Node client: https://github.com/Opteo/google-ads-api
- `simple-statistics`: https://github.com/simple-statistics/simple-statistics
- `csv-parse`: https://github.com/adaltas/node-csv
- `decimal.js`: https://github.com/MikeMcl/decimal.js
- Vitest: https://github.com/vitest-dev/vitest
- BullMQ: https://github.com/taskforcesh/bullmq
- ONNX Runtime: https://github.com/microsoft/onnxruntime

The Google Ads Node client is community-maintained, not an official Google-supported client library. Pin the version and verify API-version compatibility. Direct REST calls are also possible.

## 15. Suggested project structure

```text
src/
  app.ts
  server.ts
  config/
  modules/
    ingestion/
      adapters/
        google-ads/
        csv/
        published-benchmarks/
      ingestion.service.ts
      ingestion.worker.ts
    normalization/
      validators/
      mappers/
      normalizers/
    observations/
    cohorts/
      cohort-matcher.ts
      cohort-builder.ts
    benchmark-engine/
      metric-calculator.ts
      statistics.ts
      confidence.ts
      comparator.ts
      scorer.ts
    recommendations/
      rules/
      rule-engine.ts
      prioritizer.ts
    reports/
  models/
  repositories/
  jobs/
  shared/
    types/
    errors/
    utils/
  tests/
```

Keep pure functions in `benchmark-engine`. Repositories handle persistence. Adapters handle external formats. Express controllers should be thin.

## 16. Example pure engine flow

```ts
type CampaignMetrics = {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
};

function calculateMetrics(input: CampaignMetrics) {
  return {
    ctr: input.impressions > 0 ? input.clicks / input.impressions : null,
    cpc: input.clicks > 0 ? input.cost / input.clicks : null,
    costPerConversion:
      input.conversions > 0 ? input.cost / input.conversions : null,
  };
}
```

Build separate functions for:
- Input validation
- Metric calculation
- Percentile calculation
- Cohort matching
- Comparison
- Confidence
- Rule evaluation
- Recommendation prioritization

Do not let these functions query MongoDB or make network calls. Inject data from services.

## 17. Benchmark build pipeline

### One-time source import
1. Register the source and its licence/methodology.
2. Load source records.
3. Validate dimensions and metric definitions.
4. Normalize to canonical representation.
5. Store source lineage.
6. Generate eligible cohorts.
7. Calculate statistics.
8. Review and publish a version.

### Customer report generation
1. Load customer's campaign observations for the selected period.
2. Validate that the period is complete.
3. Calculate customer metrics.
4. Identify the campaign's dimensions.
5. Find the best valid benchmark cohort.
6. Apply documented fallback if required.
7. Compare each metric.
8. Calculate confidence and limitations.
9. Evaluate recommendation rules.
10. Save a reproducible report snapshot.

### Refresh schedule
- Google Ads sync: daily or as needed, with retries.
- Recent-period reconciliation: regularly re-fetch a rolling window.
- Public benchmarks: update when a new report is published and rights are verified.
- Cohort generation: after new eligible data arrives or on a scheduled cadence.
- Benchmark versioning: never silently overwrite a benchmark used in an existing report.

## 18. API contracts (example)

```text
POST /api/benchmark/import/csv
POST /api/benchmark/sources
POST /api/benchmark/sources/:id/validate
POST /api/benchmark/cohorts/build
GET  /api/benchmark/cohorts
GET  /api/benchmark/cohorts/:id
POST /api/benchmark/compare
GET  /api/benchmark/reports/:id
GET  /api/benchmark/recommendations/:reportId
```

Example compare request:
```json
{
  "campaignId": "campaign-123",
  "periodStart": "2026-10-01",
  "periodEnd": "2026-10-31",
  "benchmarkContext": {
    "platform": "google_ads",
    "channel": "search",
    "industryCode": "home_services",
    "countryCode": "US"
  }
}
```

Example response:
```json
{
  "reportVersion": 1,
  "benchmarkVersion": "2026-11-01.1",
  "metrics": [],
  "match": {
    "level": "industry_country",
    "sampleCount": 84,
    "confidence": "medium"
  },
  "recommendations": [],
  "limitations": []
}
```

Treat these as illustrative contracts; validate every field and authorize access to the requested customer/campaign.

## 19. Testing strategy

### Unit tests
- CTR / CPC / cost per conversion.
- Zero denominator handling.
- Percentage and currency normalization.
- Percentiles and median.
- Cohort matching hierarchy.
- Metric direction.
- Confidence rules.
- Recommendation thresholds.
- Missing-data behaviour.

### Integration tests
- CSV import to canonical observations.
- Duplicate import idempotency.
- API sync to normalized records.
- Cohort generation from observations.
- Report generation using a fixed benchmark version.
- Customer data isolation.

### Statistical tests
- Compare calculations with independently calculated known examples.
- Test large and skewed distributions.
- Test tied values and even/odd sample sizes.
- Test outliers and missing data.
- Test pooled ratio versus median-of-ratios explicitly.

### Acceptance tests
- Every metric can be traced to source values.
- Every benchmark can be traced to source, date, and methodology.
- No unsupported cohort is silently selected.
- Insufficient data produces an honest result.
- Recommendations include evidence and caveats.
- A report can be reproduced using its stored benchmark and rule versions.

## 20. Pakistan-specific strategy

Do not label US benchmark data as Pakistani benchmarks.

For Pakistan:
1. Start by collecting permissioned Pakistani customer data.
2. Ask customers for industry, campaign type, target market, and currency.
3. Separate campaigns targeting Pakistan from campaigns targeting other countries.
4. Build cohorts only when there are enough independent accounts and campaigns.
5. Until then, show international references with an explicit geography warning.
6. Consider regional comparisons only where the population and definitions are defensible.
7. Keep PKR and other currencies separate unless you have a transparent normalization methodology.
8. Publish a benchmark coverage indicator so customers know which industries have enough data.

## 21. Implementation phases

### Phase 0 — Research and specification
- Audit the current backend repository.
- Confirm supported Node version and database conventions.
- Define canonical data dictionary.
- Decide first platform and first campaign type.
- Create benchmark source registry.
- Write metric and cohort methodology before coding.

**Deliverable:** approved data dictionary and benchmark methodology.

### Phase 1 — Pure benchmark core
- Build metric calculators.
- Build statistics utilities.
- Build comparator.
- Build confidence policy.
- Build cohort matcher.
- Build rule engine.
- Write unit tests with hand-calculated fixtures.

**Deliverable:** engine works without Express or MongoDB.

### Phase 2 — CSV ingestion
- Define CSV template.
- Build parser and validation.
- Normalize and deduplicate.
- Save source lineage.
- Create sample datasets for repeatable tests.

**Deliverable:** a user-provided CSV can flow into canonical observations.

### Phase 3 — Published benchmark ingestion
- Audit report sources and licensing.
- Import only defensible aggregate values.
- Preserve statistic type (mean / median / percentile).
- Build source-specific benchmark records.
- Do not pretend aggregates are raw samples.

**Deliverable:** versioned reference benchmark catalogue.

### Phase 4 — Cohort builder and matching
- Define cohort dimensions.
- Calculate p25 / median / p75.
- Apply sample-size and privacy thresholds.
- Add transparent fallback logic.
- Add cohort quality checks.

**Deliverable:** benchmark cohorts with provenance and confidence.

### Phase 5 — Customer comparison and recommendations
- Compare campaign metrics.
- Generate metric statuses and gaps.
- Evaluate deterministic rules.
- Prioritize findings.
- Save reproducible reports.

**Deliverable:** complete benchmark report data.

### Phase 6 — Google Ads data ingestion
- Complete OAuth and account selection separately.
- Build read-only reporting adapter.
- Fetch required campaign metadata and metrics.
- Implement incremental sync, retry, and reconciliation.
- Map API values into canonical observations.

**Deliverable:** real authorized account data enters the same pipeline as CSV.

### Phase 7 — First-party benchmark population
- Obtain explicit data-use permission.
- Implement aggregation and privacy thresholds.
- Monitor cohort coverage and concentration.
- Publish new benchmark versions when eligible.

**Deliverable:** first-party benchmark cohorts.

### Phase 8 — ML experiments (only when justified)
- Choose one specific prediction/anomaly use case.
- Define labels and features.
- Build baseline.
- Train and evaluate.
- Deploy only if it beats the baseline and passes monitoring.

**Deliverable:** a measured ML feature, not AI for its own sake.

## 22. Recommended first sprint

Do not begin with OAuth, ML, or a giant dashboard. Start with a deterministic benchmark core.

1. Inspect the current backend and confirm the Node/TypeScript setup.
2. Create a benchmark data dictionary.
3. Define one initial cohort: Google Ads Search + one geography + one industry + one reporting window.
4. Create a small, clearly labelled fixture dataset.
5. Implement metric calculation and zero handling.
6. Implement median, p25, and p75.
7. Implement cohort matching and insufficient-data response.
8. Implement 4–6 recommendation rules.
9. Add tests and a sample JSON report.
10. Only then connect CSV and real API ingestion.

## 23. Mistakes to avoid

- Treating all Kaggle datasets as real campaign benchmarks.
- Treating a published industry average as thousands of individual samples.
- Mixing Search, Display, Shopping, and Performance Max without separate cohorts.
- Mixing currencies or geographies silently.
- Using campaign names as the only industry classifier.
- Comparing partial periods with full periods.
- Calling every conversion a lead.
- Using a simple average when the methodology calls for a median.
- Showing a precise-looking score from weak data.
- Making recommendations from tiny sample sizes.
- Training an ML model before defining the target and collecting representative labels.
- Reusing customer data for pooled benchmarking without appropriate permission.
- Overwriting benchmark versions without report reproducibility.

## 24. Useful references

### Google Ads
- Reporting: https://developers.google.com/google-ads/api/docs/reporting/overview
- Segmentation: https://developers.google.com/google-ads/api/docs/reporting/segmentation
- Date ranges: https://developers.google.com/google-ads/api/docs/query/date-ranges
- Fields reference: https://developers.google.com/google-ads/api/fields/v26/overview
- Client libraries: https://developers.google.com/google-ads/api/docs/client-libs

### Benchmark research
- WordStream 2026 report: https://www.wordstream.com/blog/2026-google-ads-benchmarks
- Open benchmark compilation to audit: https://github.com/ivitskiy/google-ads-benchmark-2026

### Node.js repositories
- Google Ads API client: https://github.com/Opteo/google-ads-api
- Simple Statistics: https://github.com/simple-statistics/simple-statistics
- CSV parser: https://github.com/adaltas/node-csv
- Decimal.js: https://github.com/MikeMcl/decimal.js
- Vitest: https://github.com/vitest-dev/vitest
- BullMQ: https://github.com/taskforcesh/bullmq
- ONNX Runtime: https://github.com/microsoft/onnxruntime

---

## 25. Prompt for Claude Code

Read this entire document before making changes.

The current task is ONLY the XpertPPC Benchmark Engine. The frontend and other application work are out of scope for now.

Use the existing backend conventions and implement the engine in Node.js + TypeScript + Express.js + MongoDB. Do not introduce Python or an ML service unless a concrete requirement justifies it.

Start by inspecting the repository and reporting:
1. Existing backend structure and conventions.
2. Existing dependencies and Node version.
3. Existing models and database patterns.
4. What can be reused.
5. Any conflicts between this blueprint and the existing code.
6. A phased implementation plan.

Do not immediately rewrite files or make broad changes. First propose the data dictionary, canonical observation schema, benchmark methodology, and test plan. Wait for approval before making structural changes.

When implementation begins:
- Keep the benchmark calculation core pure and independent of Express, MongoDB, and external APIs.
- Use TypeScript types and runtime validation.
- Preserve raw source lineage.
- Make imports idempotent.
- Use median and percentiles with clear sample units.
- Never treat published aggregates as raw campaign samples.
- Never silently mix geographies, currencies, platforms, or campaign types.
- Return insufficient-data states honestly.
- Make recommendations evidence-based and deterministic first.
- Add tests for all formulas, edge cases, cohort matching, and recommendation rules.
- Do not fabricate benchmark data or claim that sample fixtures are real.
- Do not connect to Google Ads or modify customer accounts until the core and ingestion contracts are reviewed.

Implement one phase at a time and report changed files, tests run, and remaining issues after each phase.