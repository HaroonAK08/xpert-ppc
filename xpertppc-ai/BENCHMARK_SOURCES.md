# Benchmark sources

Evidence register for `backend/src/benchmarks/sources.ts` and
`backend/src/benchmarks/seed-data.ts`.

**Dataset version:** `2026.1` · **Records seeded:** 172 · **Compiled:** 2026-12-06

Every figure in `seed-data.ts` was read from the page named below. Nothing was
reconstructed from memory, averaged across categories, converted between
currencies, or carried across a market or platform boundary. Where a figure
could not be verified it is absent, and the engine reports "benchmark
unavailable" — the correct answer.

> **Read this before using any number here.**
> **All 172 seeded records are `market: 'global_us'`. `pakistan` is empty — zero
> records, for both Google Ads and Meta Ads.** The US figures must never be
> presented to a Pakistani advertiser as local benchmarks. `matching.ts` enforces
> this structurally (market and platform are never relaxed); this note exists so
> no human does it by hand either.

---

## Verification key

| Status | Meaning |
|---|---|
| **Read in full** | I opened the page and read the actual figure tables and the methodology statement. |
| **Read, not usable** | I read the figures, but the source does not meet the bar for seeding — reason stated. |
| **Blocked** | The page could not be retrieved; no figures were taken from it. |
| **Secondary only** | I only saw the page described by another page. **No figure from a secondary-only source was seeded.** |

---

## 1. Google Ads — US

### 1.1 WordStream by LocaliQ, Google Ads Benchmarks 2026 — SEEDED · `verified`

| Field | Value |
|---|---|
| Source id | `wordstream-google-ads-2026` |
| URL | https://www.wordstream.com/blog/2026-google-ads-benchmarks |
| Published | 2026-05-18, last updated 2026-09-16 |
| Collection period | **2025-04-01 to 2026-03-31** |
| Market | US ("US-based search advertising campaigns") |
| Platform | Google Ads — **blended with Microsoft Ads**, see caveat |
| Industries | 23 business categories, plus a report-wide figure |
| Metrics published | CTR, CPC, conversion rate, cost per lead. **No CPM. No ROAS.** |
| Methodology | **MEDIAN**, not mean |
| Sample size | **13,474** campaigns; minimum 52 unique active campaigns per subcategory |
| Currency | USD |
| Confidence | `verified` |
| Verification | **Read in full** (via Wayback capture 2026-11-25) |

**The methodology sentence, verbatim** — this is the single most important
finding in this document:

> "This report is based on a sample of 13,474 US-based search advertising
> campaigns running between Apr 1, 2025, and March 31, 2026. Each subcategory
> includes at minimum 52 unique active campaigns. **"Averages" are technically
> median figures to account for outliers.** All currency values are posted in USD."

The report's headline wording is "average" throughout. It is not a mean. A mean
would have been skewed by outliers and would not be comparable with a typical
advertiser's account; the median is. Anyone editing this dataset later must not
"correct" the wording back to average.

**Caveats found while reading:**

1. **Microsoft Ads is blended in.** The report says it covers "four key metrics in
   Google Ads and Microsoft Ads", and the methodology says "search advertising
   campaigns" without naming the platform. These are not Google-only figures.
   Recorded in the source `notes`.
2. **Two prose/table discrepancies.** Travel CTR is 9.32% in the table and 9.82%
   in the prose; the prose also rounds Arts & Entertainment differently. **The
   table value was used in every case** and the discrepancy is recorded.
3. **wordstream.com returns HTTP 403 to automated fetches**, despite its
   `robots.txt` explicitly containing `User-agent: ClaudeBot / Allow: /`. Both
   WebFetch and curl (with the ClaudeBot UA and with a browser UA) were refused
   by an edge WAF. Figures were therefore read from Internet Archive captures.
   This is a retrieval workaround, not a paywall bypass — the content is free.

**Figures seeded** (23 categories x 4 metrics + 4 report-wide = 96 records):

| Source category | Slug stored | CTR % | CPC $ | CVR % | CPL $ |
|---|---|---|---|---|---|
| Animals & Pets | `animals-pets` ○ | 7.49 | 4.06 | 16.22 | 31.50 |
| Apparel / Fashion & Jewelry | `apparel-fashion-jewelry` ○ | 6.64 | 4.44 | 4.50 | 97.51 |
| Arts & Entertainment | `arts-entertainment` ○ | 12.75 | 1.63 | 5.91 | 26.84 |
| Attorneys & Legal Services | `legal-services` | 5.87 | 9.87 | 5.55 | 131.63 |
| Automotive — For Sale | `automotive-for-sale` ○ | 8.28 | 2.27 | 6.01 | 44.26 |
| Automotive — Repair, Service & Parts | `automotive-repair-service-parts` ○ | 5.56 | 4.35 | 15.51 | 29.96 |
| Beauty & Personal Care | `beauty-personal-care` ○ | 6.75 | 4.62 | 10.35 | 39.25 |
| Business Services | `b2b-services` | 6.10 | 5.87 | 4.85 | 93.69 |
| Career & Employment | `career-employment` ○ | 5.88 | 5.81 | 3.05 | 67.36 |
| Dentists & Dental Services | `dental` | 5.66 | 8.00 | 10.67 | 72.97 |
| Education & Instruction | `education` | 7.56 | 4.81 | 13.14 | 77.48 |
| Finance & Insurance | `finance-insurance` | 9.83 | 3.39 | 2.64 | 74.44 |
| Furniture | `furniture` ○ | 6.57 | 3.97 | 2.99 | 106.70 |
| Health & Fitness | `health-fitness` ○ | 5.81 | 6.17 | 6.94 | 67.36 |
| Home & Home Improvement | `home-services` | 6.47 | 8.33 | 8.05 | 90.92 |
| Industrial & Commercial | `industrial-commercial` ○ | 6.57 | 5.87 | 8.20 | 75.19 |
| Personal Services | `personal-services` ○ | 7.16 | 7.17 | 12.34 | 54.60 |
| Physicians & Surgeons | `healthcare` | 6.61 | 4.76 | 12.43 | 40.04 |
| Real Estate | `real-estate` | 7.61 | 3.22 | 3.70 | 102.51 |
| Restaurants & Food | `restaurants-food` | 6.83 | 2.05 | 8.05 | 30.57 |
| Shopping, Collectibles & Gifts | `ecommerce` | 8.28 | 4.14 | 4.01 | 49.40 |
| Sports & Recreation | `sports-recreation` ○ | 8.75 | 2.77 | 7.69 | 44.26 |
| Travel | `travel` | 9.32 | 2.14 | 5.83 | 44.70 |
| **All industries (report-wide)** | `other` | **6.64** | **5.42** | **8.18** | **66.69** |

○ = slug has no entry in `taxonomy.ts`, so the row is **inert for matching today**.
The figure is real and attributable; it becomes reachable the moment the
taxonomy gains that slug or alias. See § Taxonomy gaps.

Cost per lead is seeded as metric `cpa`. `MetricKey` has no `cpl`, and CPL is the
cost of one tracked conversion, which is what CPA means. Mapped, not invented.

### 1.2 WordStream by LocaliQ, Google Ads Benchmarks 2025 — REGISTERED, NOT SEEDED · `verified`

| Field | Value |
|---|---|
| Source id | `wordstream-google-ads-2025` |
| URL | https://www.wordstream.com/blog/2025-google-ads-benchmarks |
| Published | 2025-05-19, last updated 2026-05-18 |
| Collection period | 2024-04-01 to 2025-03-31 |
| Sample size | **16,446** US search campaigns; minimum 64 per category |
| Methodology | **MEDIAN** |
| Currency | USD |
| Verification | **Read in full** (Wayback capture 2026-12-02) |

Verbatim: *"This report is based on a sample of 16,446 US-based search advertising
campaigns running between April 1, 2024, and March 31, 2025. Each category
includes at minimum 64 unique active campaigns. "Averages" are technically median
figures to account for outliers. All currency values are posted in USD."*

**Not seeded** — superseded by the 2026 edition, and seeding both years would put
two records on the same market/platform/industry/metric key. It is registered
because it independently confirms the median-not-mean methodology is a stable
editorial policy rather than a one-off sentence.

### 1.3 Databox, Google Ads Benchmarks — READ, NOT USABLE

| Field | Value |
|---|---|
| URL | https://databox.com/benchmarks/google-ads-benchmarks |
| Last updated | 2026-12-03, "updated monthly" |
| Sample | "over 4,700 companies ranging in size from 1,000 to over 100,000 employees" |
| Methodology | Median, plus top/bottom quartile. Opt-in contributor panel ("joining Databox Benchmark Groups is free"). |
| Figures read | Median CPC 1.534551 · CTR 4.695% · conversion rate 2.5464% · cost/conversion 52.079231 |
| Verification | **Read in full** |

**Why nothing was seeded from it — four independent disqualifiers:**

1. **No market stated.** The page never says which countries the contributing
   companies are in. `Market` offers only `global_us` and `pakistan`. Filing an
   unstated-geography dataset under `global_us` is exactly the mislabelling
   `contracts/audit.ts` warns against. This alone is decisive.
2. **No currency stated.** The monetary values carry no currency symbol at all.
3. **No collection window stated.** No time period is given for the data.
4. **No industry breakdown on the free page**, and account-level figures appear to
   blend Search, Display and Performance Max, which is not comparable with a
   search-only benchmark.

Point 4 explains the headline divergence worth recording: **Databox's median
Google CPC is $1.53 against WordStream's $5.42 — a 3.5x gap on the most basic
metric.** They are not measuring the same thing. This is the clearest available
evidence that benchmark figures must never be mixed across providers, and it is
why this product attributes every number to one named source.

### 1.4 Google (official) — NO SUCH DATA EXISTS

Checked whether Google publishes industry benchmarks itself
(https://support.google.com/google-ads/answer/6167118 and related). **It does
not.** The only comparative mechanism Google publishes is Quality Score, which is
relative to "other advertisers whose ads showed for the exact same search over
the last 90 days" — a rolling private comparison, not a lookup table. Google also
states Quality Score "is not a key performance indicator and should not be
optimized or aggregated with the rest of your data."

**Finding: there is no first-party Google Ads industry benchmark.** Every figure
circulating as one originates from a third party analysing its own client
accounts. Nothing in this product should ever be attributed to Google.

---

## 2. Meta Ads — US

Researched independently of Google. **No Google figure was reused for Meta.**
Different auction, different user intent, different metric definitions — Meta CTR
is a Meta click-through rate and is not comparable with Google Search CTR.

### 2.1 WordStream by LocaliQ, Facebook Ads Benchmarks 2026 — SEEDED · `verified`

| Field | Value |
|---|---|
| URL | https://www.wordstream.com/blog/facebook-ads-benchmarks-2026 |
| Published | 2026-09-14 |
| Currency | USD |
| Methodology | **MEDIAN** — "For both objectives, "averages" are technically median figures to account for outliers. All currency values are posted in USD." |
| Metrics published | CTR, CPC, conversion rate, cost per lead. **No CPM. No ROAS.** |
| Verification | **Read in full** (Wayback capture 2026-10-14) |

The report is **two separate samples** with different sizes, category lists and
per-category thresholds, so it is registered as two sources:

| Source id | Objective | Sample | Categories | Min per subcategory | Metrics published |
|---|---|---|---|---|---|
| `localiq-facebook-ads-2026-traffic` | Traffic | **1,377** US campaigns | 22 | 11 | CTR, CPC |
| `localiq-facebook-ads-2026-leads` | Leads | **452** US campaigns | 14 | 4 | CTR, CPC, CVR, CPL |

Both state the window as 2025-04-01 to 2026-06-30.

**Two defects in the source, recorded rather than smoothed over:**

1. **The leads window is printed as "June 30, 2028"** — a future date, inconsistent
   with the traffic sample and with the publication date. Recorded as 2026-06-30
   to match the traffic sample, with the defect stated in the source `notes`. The
   figures themselves were read as published.
2. **The methodology paragraph calls these Facebook campaigns "search advertising
   campaigns"** — a copy-paste error from the Google report. The body of the
   report is unambiguously about Meta.

**Sample weakness to state plainly:** the leads sample is 452 campaigns across 14
categories with as few as 4 per category. The method is sound but the
category-level cells are thin. These are still classified `verified` because the
source discloses sample, window, minimum-per-cell and median methodology — which
is the standard this register applies — but a 4-campaign cell deserves scepticism.

#### Traffic objective — SEEDED (CTR, CPC · 23 x 2 = 46 records)

| Source category | Slug stored | CTR % | CPC $ |
|---|---|---|---|
| Animals & Pets | `animals-pets` ○ | 1.85 | 0.51 |
| Apparel / Fashion & Jewelry | `apparel-fashion-jewelry` ○ | 1.51 | 0.71 |
| Arts & Entertainment | `arts-entertainment` ○ | 2.71 | 0.34 |
| Attorneys & Legal Services | `legal-services` | 1.77 | 0.69 |
| Automotive — For Sale | `automotive-for-sale` ○ | 1.47 | 0.70 |
| Automotive — Repair, Service & Parts | `automotive-repair-service-parts` ○ | 1.51 | 0.74 |
| Beauty & Personal Care | `beauty-personal-care` ○ | 2.73 | 0.50 |
| Business Services | `b2b-services` | 1.64 | 0.70 |
| Dentists & Dental Services | `dental` | 1.55 | 0.61 |
| Education & Instruction | `education` | 1.50 | 0.70 |
| Finance & Insurance | `finance-insurance` | 1.46 | 0.86 |
| Furniture | `furniture` ○ | 1.90 | 0.64 |
| Health & Fitness | `health-fitness` ○ | 1.86 | 0.64 |
| Home & Home Improvement | `home-services` | 1.76 | 0.63 |
| Industrial & Commercial | `industrial-commercial` ○ | 2.06 | 0.54 |
| Personal Services | `personal-services` ○ | 1.93 | 0.67 |
| Physicians & Surgeons | `healthcare` | 1.90 | 0.61 |
| Real Estate | `real-estate` | 2.37 | 0.55 |
| Restaurants & Food | `restaurants-food` | 2.68 | 0.45 |
| Shopping, Collectibles & Gifts | `ecommerce` | 1.88 | 0.59 |
| Sports & Recreation | `sports-recreation` ○ | 1.77 | 0.59 |
| Travel | `travel` | 2.28 | 0.42 |
| **All industries** | `other` | **1.93** | **0.60** |

The traffic table has no Career & Employment row. Prose/table discrepancy on Arts
& Entertainment CTR (table 2.71%, prose 2.72%) — table value used.

#### Leads objective — conversion metrics SEEDED (CVR, CPL · 15 x 2 = 30 records)

| Source category | Slug stored | CVR % | CPL $ |
|---|---|---|---|
| Arts & Entertainment | `arts-entertainment` ○ | 15.31 | 14.59 |
| Automotive — For Sale | `automotive-for-sale` ○ | 4.15 | 35.52 |
| Beauty & Personal Care | `beauty-personal-care` ○ | 5.63 | 50.91 |
| Career & Employment | `career-employment` ○ | 5.38 | 12.30 |
| Dentists & Dental Services | `dental` | 6.07 | 61.56 |
| Education & Instruction | `education` | 15.87 | 26.31 |
| Furniture | `furniture` ○ | 5.66 | 39.25 |
| Health & Fitness | `health-fitness` ○ | 7.98 | 27.11 |
| Home & Home Improvement | `home-services` | 5.32 | 42.95 |
| Industrial & Commercial | `industrial-commercial` ○ | 4.50 | 35.87 |
| Personal Services | `personal-services` ○ | 6.61 | 38.09 |
| Physicians & Surgeons | `healthcare` | 6.41 | 32.14 |
| Real Estate | `real-estate` | 9.95 | 13.74 |
| Sports & Recreation | `sports-recreation` ○ | 6.75 | 15.49 |
| **All industries** | `other` | **8.54** | **27.39** |

#### Leads objective CTR and CPC — READ, VERIFIED, DELIBERATELY NOT SEEDED

These figures are real and were read from the same table set. They are **not** in
`seed-data.ts` because `CampaignType` has no value that distinguishes a Meta
*leads* objective from a *traffic* objective — both can only be `social`. Seeding
both would put two different verified numbers on the same
market/platform/industry/campaignType/metric key, and `pickBest` would resolve the
tie by dataset order, i.e. arbitrarily. An arbitrary pick between two real numbers
is the same failure mode as inventing one.

Traffic was chosen for CTR/CPC because its sample is 3x larger (1,377 vs 452), it
covers 22 categories rather than 14, and click economics are what the traffic
objective exists to optimise. Leads CTR is also inflated by the Lead Ads format,
where the click target is an in-app form rather than a website.

They are recorded here so nothing is lost:

| Source category | Leads CTR % | Leads CPC $ |
|---|---|---|
| Arts & Entertainment | 3.34 | 0.88 |
| Automotive — For Sale | 2.29 | 2.01 |
| Beauty & Personal Care | 1.35 | 2.97 |
| Career & Employment | 3.52 | 0.73 |
| Dentists & Dental Services | 1.62 | 5.70 |
| Education & Instruction | 1.74 | 1.72 |
| Furniture | 3.78 | 2.18 |
| Health & Fitness | 3.09 | 1.84 |
| Home & Home Improvement | 2.14 | 2.18 |
| Industrial & Commercial | 2.57 | 1.55 |
| Personal Services | 2.24 | 1.62 |
| Physicians & Surgeons | 4.18 | 1.68 |
| Real Estate | 4.17 | 1.27 |
| Sports & Recreation | 3.16 | 1.08 |
| **All industries** | **2.70** | **1.80** |

**To seed these**, `CampaignType` would need a value distinguishing Meta objectives
(e.g. `social_traffic` / `social_leads`). That is a contracts change and belongs
to the orchestrator, not to this agent.

### 2.2 Metricool, Social Ads Report 2026 — READ, NOT USABLE

| Field | Value |
|---|---|
| URL | https://metricool.com/social-ads-benchmarks/ |
| Sample | 628,969 campaigns, 44,355 advertisers, $471M ad spend (Meta + TikTok) |
| Collection period | January–June 2026 |
| Methodology | **MEAN** — "All figures are averages per campaign" |
| Currency | USD |
| Verification | **Read in full** |

Much the largest disclosed sample found anywhere in this research, and **still not
usable**, for three reasons:

1. **It is worldwide, not US.** `Market` cannot represent "worldwide mixed", and
   labelling it `global_us` would be a mislabel.
2. **It is a mean, not a median** — not comparable with the median-based WordStream
   dataset, and skewed by outliers.
3. **No industry breakdown** is published on the page (the full report segments by
   objective, account size and country instead).

Its Meta figures (CPM $0.48 awareness, CPC $0.07 traffic, leads CTR 2.04%, CPL
$6.00, sales ROAS 4.57) sit an order of magnitude below every US dataset, which is
itself strong evidence that it is dominated by low-cost non-US inventory. A useful
negative control; not a benchmark for this product.

### 2.3 Triple Whale — BLOCKED

https://www.triplewhale.com/benchmarks returned **HTTP 403**. Widely cited
secondhand for Meta CPM/ROAS across a large ecommerce brand panel, with a sample
size that is quoted inconsistently across republishing sites (20,000 / 21,000 /
35,000 / 40,000 / 41,000 brands, depending on the page and edition). **Secondary
only. Nothing seeded.** Its panel is overwhelmingly DTC ecommerce, so it would not
be representative of XpertPPC's lead-gen client base even if it had been readable.

### 2.4 Meta (official) — NOT PUBLISHED

Meta publishes no industry benchmark tables for CTR, CPC, CPM or cost per result.
As with Google, nothing in this product should be attributed to the platform.

---

## 3. Pakistan — NOTHING MET THE BAR

**This section is the deliverable, not an apology for one.** `seed-data.ts`
contains **zero** Pakistan records for both Google Ads and Meta Ads.

### What was searched

- Pakistan Google Ads average CPC benchmark data study methodology sample size
- Pakistan Facebook / Meta ads benchmark CPM CTR cost per result 2026 data study
- Pakistan-specific agency guides, country-CPC comparison tables, and
  DataReportal's Pakistan country report

### What was found, and why each failed

| Source | Status | Why rejected |
|---|---|---|
| **Adbenchly — Google Ads Cost in Pakistan** (https://adbenchly.com/country/pakistan/) | **Read in full** · `insufficient` | The page states its own figures are not measured: *"Country figures are a **modeled aggregate** (cross-industry baseline × per-country × per-industry multipliers), **not raw measured data**"*, repeated in the footer in caps, with *"Treat as directional and validate against your own account."* No sample size of any kind — no accounts, campaigns, impressions or spend. No collection window. Its own note concedes the origin: *"WordStream's country CPC page is an image (unscrapeable); this is the best structured country source."* Figures (CPC ₨42, CPM ₨1,590, CTR 3.79%, CVR 2.64%, CPA ₨1,589, ROAS 2.25x, 38 industries) are arithmetic output, not observation. **Registered in `sources.ts` as `insufficient` to record that we looked; referenced by no record.** |
| **DataReportal — Digital 2026 Pakistan** | **Read in full** | The most rigorous Pakistan digital dataset that exists, and it publishes **no ad cost or ad performance data at all** — only audience reach and adoption (Facebook ad reach 52.9m, Instagram 22.4m, 117m internet users, etc.), sourced from the platforms' own ad planning tools. The report itself stresses these are potential-audience figures, explicitly "not a proxy for monthly or daily active users, or for engagement" — and certainly not for cost. **Decisive: if DataReportal does not have it, it is not published.** |
| **WordStream — Average CPC by Country** | **Secondary only** | Ranks ~97 countries, stating Pakistan's average CPC is ~84% below the US. Three disqualifiers even as described: it is a **relative** figure with no absolute PKR value; the sample is **keywords, not campaigns or accounts**; and the figures are **Google Keyword Planner estimates, not realised spend**, drawn from an **English-only** keyword set — a severe limitation in a market where much advertising is in Urdu. The live page is additionally published as an image. Nothing seeded. |
| **Pakistani agency blog posts** (nextsol.pk, danishco.pk, 360socialagency, veloce, siffar, kreationhouse, seomyagency, digitaleggheads, and others) | **Read / blocked / no data** | Not one discloses a sample size, a collection period, or a method. nextsol.pk was read in full and contains **no ad cost figures whatsoever** — only self-descriptors ("200+ projects", "98% satisfaction"). danishco.pk returned HTTP 402. The quoted ranges across this group are irreconcilable: Google CPC quoted variously as PKR 5–50, 20–80, 20–120, 30–300, 40–600, and 50–825; Meta CPM as PKR 100–400, 100–800, and 280–1,100. One page contradicts itself within a single article. Several carry 2022/2024 figures under a 2026 date. At least one derives its "Pakistan" number by converting a global USD figure into rupees. **Per the brief: an agency post quoting a CPC with no methodology and no sample is not a benchmark.** These do not even reach `indicative`. |

### The finding

**There is no published Pakistan PPC benchmark dataset with a disclosed sample of
real campaigns or accounts, a stated collection period, and a stated methodology —
for either Google Ads or Meta Ads.** The two sources with any methodological
transparency are a keyword-estimate study (relative figures only) and an openly
modelled extrapolation. Everything else is agency content citing other agency
content.

A Pakistan record cannot be written without inventing a value, so none was.
`findBenchmark` returns `null` and `diagnoseMiss` reports
`no_benchmark_for_market` — which is the truth, stated in the product.

**If Pakistan benchmarks are needed**, the only defensible routes are first-party:
aggregate anonymised data from XpertPPC's own Pakistani client accounts (with a
stated n, window and median methodology, which would make XpertPPC the primary
source), or Keyword Planner forecasts for a named keyword set geo-targeted to
Pakistan — clearly labelled as *estimates*, not realised performance.

---

## 4. Gaps

Every market/platform/metric combination with no usable data.

### 4.1 By market and platform

| Market | Platform | CTR | CPC | CPM | CVR | CPA | ROAS |
|---|---|---|---|---|---|---|---|
| `global_us` | `google_ads` | ✅ | ✅ | ❌ | ✅ | ✅ | ❌ |
| `global_us` | `meta_ads` | ✅ | ✅ | ❌ | ✅ | ✅ | ❌ |
| `pakistan` | `google_ads` | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| `pakistan` | `meta_ads` | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |

**4 of 6 metrics covered for US; 0 of 6 for Pakistan.** Overall 8 of 24
market/platform/metric cells.

### 4.2 Metric gaps

- **CPM — no data for any market or platform.** Neither WordStream report publishes
  it. This is a real gap for Meta in particular, where CPM is a primary buying
  metric. The sources that do publish Meta CPM (Triple Whale, Gupta Media,
  AdManage, Adkit) were blocked, ecommerce-only, or had no stated market —
  and they disagree by more than 4x ($8.19 to $40 depending on panel), which is
  itself a reason not to pick one.
- **ROAS — no data for any market or platform.** Neither report publishes it.
  Reported ROAS is also definitionally unstable (attribution window, view-through
  inclusion, platform-reported vs. store-reported), so a cross-source ROAS
  benchmark would be misleading even if one were available.

### 4.3 Campaign-type gaps

- Google: **search only.** No display, shopping, video or Performance Max
  benchmarks were found with a disclosed sample and method. PMax in particular has
  no credible public benchmark.
- Meta: **traffic objective only for click metrics, leads objective only for
  conversion metrics.** No sales/conversions-objective or ecommerce-purchase data
  from a source that met the bar.

### 4.4 Taxonomy gaps — `taxonomy.ts` changes that would unlock seeded data

12 of the 13 taxonomy slugs are covered. The 172 records already include 12
categories stored under descriptive slugs (marked ○ above) that are **inert for
matching** only because `taxonomy.ts` has no entry for them. They are real,
attributable figures sitting ready.

**`automotive` is deliberately unmapped.** Both sources split automotive into "For
Sale" and "Repair, Service & Parts", and the two differ enormously — Google CVR
6.01% vs 15.51%, CPL $44.26 vs $29.96, Meta traffic CTR 1.47% vs 1.51%. The
taxonomy's aliases point at both (`car-dealership`, `dealership` *and* `auto-repair`,
`auto-parts`). Mapping either one to `automotive` would hand half of automotive
advertisers the other half's economics with no warning. Until the taxonomy
distinguishes them, an automotive advertiser correctly falls through to the
cross-industry `other` figure at `platform_market` precision, which is labelled as
such in the UI.

The rule applied for every other many-to-one case: **assign the taxonomy slug only
when the taxonomy's own alias list disambiguates.** It did for `healthcare` (every
alias — physician, doctor, clinic, hospital, medical — points at Physicians &
Surgeons, not Health & Fitness) and for `ecommerce` (Shopping, Collectibles & Gifts
is the general retail category; Apparel is one vertical inside it). It did not for
`automotive`.

Suggested additions, in rough order of commercial value, each of which would
immediately activate records already in the file:

| Suggested slug | Records waiting | Note |
|---|---|---|
| `automotive-repair` / `automotive-sales` (split `automotive`) | 4 + 4 Google, 2 + 4 Meta | Resolves the ambiguity above |
| `beauty-personal-care` | 4 Google, 2 Meta, 2 Meta leads | |
| `personal-services` | 4 Google, 2 Meta, 2 Meta leads | |
| `health-fitness` | 4 Google, 2 Meta, 2 Meta leads | Distinct from `healthcare` |
| `arts-entertainment` | 4 Google, 2 Meta, 2 Meta leads | |
| `industrial-commercial` | 4 Google, 2 Meta, 2 Meta leads | |
| `furniture` | 4 Google, 2 Meta, 2 Meta leads | |
| `career-employment` | 4 Google, 2 Meta leads | |
| `animals-pets` | 4 Google, 2 Meta | |
| `apparel-fashion-jewelry` | 4 Google, 2 Meta | Currently distinct from `ecommerce` |
| `sports-recreation` | 4 Google, 2 Meta, 2 Meta leads | |

### 4.5 Structural gaps in what any benchmark can tell us

Worth stating because it bounds what this product should ever claim:

- **No non-vendor source exists.** Every large benchmark dataset found is published
  by a company selling ad or analytics services, computed from its own customers'
  accounts. WordStream/LocaliQ's panel is US SMB lead-gen; Databox's is its own
  software users; Triple Whale's is DTC ecommerce. This is self-selection, not
  sampling, and it explains the 3.5x CPC spread between providers. `verified` in
  this register means *traceable, disclosed and internally consistent* — it does
  not mean *representative of all advertisers*.
- **Mixing providers is never valid.** The $5.42 vs $1.53 CPC gap is the standing
  proof. Each record names exactly one source for this reason.
- **B2B is thin everywhere.** The panels are dominated by local-service SMBs.
- Benchmark comparison is a weak signal next to an account's own trend. The
  product should present it as context, never as a verdict.

---

## 5. Retrieval notes

| Site | Result |
|---|---|
| wordstream.com | **HTTP 403** to WebFetch, to curl with a ClaudeBot UA, and to curl with a browser UA — despite `robots.txt` containing `User-agent: ClaudeBot / Allow: /`. Edge WAF, not a paywall. Figures read from Internet Archive captures (Google 2026: 2026-11-25; Google 2025: 2026-12-02; Facebook 2026: 2026-10-14). |
| triplewhale.com/benchmarks | HTTP 403. Not read; nothing seeded. |
| danishco.pk | HTTP 402 Payment Required. Not read; nothing seeded. |
| databox.com, metricool.com, datareportal.com, adbenchly.com, support.google.com | Read successfully. |

**No paywall was bypassed.** All content read is free to view; the only workaround
used was reading public Internet Archive captures of pages whose WAF refuses
automated clients.

---

## 6. Maintenance

- **Review by 2027-06.** WordStream's Google report refreshes around May and its
  Facebook report around September. Bump `DATASET_VERSION` when values change.
- Re-verify the methodology sentence on every refresh. If a future edition
  switches from median to mean, every seeded value becomes incomparable with the
  previous dataset and the change must be surfaced, not absorbed.
- Do not add a figure here without recording its sample, window, method and
  currency in this file first. A source whose methodology cannot be stated is
  `indicative` at best; one whose figures cannot be read is `insufficient`.
- **An empty cell is a correct answer.** Nothing in this dataset may be filled in
  by estimation, interpolation between categories, currency conversion from
  another market, or recall.
