# XpertPPC Ads Grader — Architecture

How a CSV becomes a report, and which module is allowed to decide what.

```
  browser                      API                         engines
  ───────                      ───                         ───────
  GET /api/v1/config ─────────► config/            (markets, platforms,
                                 registry           industries, metrics,
                                                    currencies)
  POST .../analyze ──────────► resolveConfiguration()
     file + selections              │
                                    ├── rejected ──► 400 { issues[] }
                                    │
                                    ▼
                            ResolvedConfiguration ──► AuditContext
                                    │
                                    ▼
                          SOURCE ADAPTER  (csv@1)
                     [ google_ads_api | meta_api | history
                       declared, NOT implemented ]
                                    │
                                    ▼
                             AdDataset  ── provenance + fingerprint
                           (canonical model)   + ingestion counts
                                    │
                                    ▼
                            buildAuditReport()
                                    │
             ┌──────────┬───────────┼───────────┬────────────┐
             ▼          ▼           ▼           ▼            ▼
          analyze   detectFindings  compareAll  confidence  grade
             │          │              │           │          │
             └──────────┴──── metrics.ts ──────────┴──────────┘
                                    │
                            normalize + dedupe
                                    │
                                    └──► buildRecommendations
                                                 │
                                                 ▼
                                   one payload: served, stored, PDF'd
                                   stamped: engine / rules / dataset /
                                            config / input fingerprint
```

---

## 1. The configuration registry — `backend/src/config/`

The single definition of **what is being analysed**. Markets, platforms, campaign types,
industries, subcategories, metrics and currencies are declared here once and imported
everywhere, including by the browser via `GET /api/v1/config`.

| File | Holds |
|---|---|
| `markets.ts` | Market ids, labels, benchmark coverage, and the reason when coverage is `none`. **No default currency** — see §1.2. |
| `platforms.ts` | Platform ids, route slugs, the campaign types each platform can run. |
| `industries.ts` | The taxonomy: id, label, aliases, `benchmarkKey`, subcategories. |
| `metrics.ts` | Metric id, unit, direction, formula, numerator/denominator, and the per-platform meaning. |
| `currencies.ts` | Accepted ISO codes. |
| `resolve.ts` | `resolveConfiguration()` — the gate. |
| `env.ts` | Runtime settings (port, CORS, upload limit). |

`contracts/audit.ts` re-exports from here rather than redeclaring. There is no second
list to drift.

### 1.1 `benchmarkKey` and subcategories

An industry's `benchmarkKey` is the dataset slug to query. It is `null` when the industry
has subcategories, because the parent is not a benchmark key:

```
automotive (benchmarkKey: null)
  ├── automotive-for-sale                  "Vehicle sales (dealerships, listings)"
  └── automotive-repair-service-parts      "Repair, servicing & parts"
```

A dealership sells a high-value vehicle after months of consideration; a workshop sells a
brake job this afternoon. Their cost per acquisition is not the same quantity, and the
published research separates them. Selecting "Automotive" without a subcategory is
**rejected**, not averaged.

Two tests make the taxonomy and the dataset impossible to drift apart: every
`benchmarkKey` the taxonomy offers must exist in the dataset, and every dataset industry
must be reachable from the taxonomy. The automotive bug fails the first; the twelve
unreachable verticals fail the second.

### 1.2 Market does not imply currency

Nothing maps a market to a currency. A Pakistani agency reporting in USD is ordinary, and
so is one reporting in PKR. Cost benchmarks are published in USD; comparing a rupee
figure against a dollar one produces a number that divides cleanly and means nothing. We
do not convert, because a conversion needs a rate and a date and inventing either would
be the fabrication this product exists to avoid.

### 1.3 `resolveConfiguration` — reject, never substitute

The distinction the gate keeps:

- **Not supplied** → a supported state. Industry and currency may genuinely be unknown;
  a notice is recorded and the analysis proceeds.
- **Supplied but unrecognised** → `400` with `{ field, code, message }` per issue. We do
  not guess what was meant.

It previously coerced an unknown market to `global_us` and an unknown industry to `null`,
so a typo produced a confident report about a market nobody asked for.

Whatever comes out is the configuration for the whole request. `toAuditContext()` is a
straight projection with no lookups of its own, so the form, the report body and the PDF
cannot print three different names for one selection.

---

## 2. The calculation layer — `backend/src/engines/metrics.ts`

Every metric in the product is computed here, once. `analyze.ts`, `detection.ts` and
`grading.ts` each used to carry private copies with their own constants.

Two rules:

1. **Rates are weighted.** An account rate is computed from aggregated totals, never from
   an average of per-campaign rates. Averaging percentages gives a 100-impression
   campaign the same vote as a 10,000-impression one — which is how one account was
   reported at both 2.90% and 3.22% CTR in a single document.
2. **Missing is not zero.** `null` survives every operation. Zero is a measurement; null
   is the absence of one.

| Export | Purpose |
|---|---|
| `rate(n, d, scale)` | A ratio, or null when either side is unknown or the denominator is zero. |
| `sumField` / `aggregate` | All-null in ⇒ null out. Partial gaps reported via `incompleteFields`. |
| `deriveMetrics` / `summarize` | Totals plus every rate. |
| `summarizeExcluding(rows, i)` | A reference computed without one row, so "the rest of this account" means it. |
| `share(part, whole)` | Clamped; returns null rather than "200% of account spend" when a credit row deflates the total. |
| `differencePct` | Signed. Direction is NOT applied — only `METRIC_DIRECTION` decides whether a sign is good news. |

---

## 3. Request flow — `routes/analyze.ts`

1. Reject a non-CSV upload, or one over the size limit (multer; 413 with a JSON body).
2. `resolveConfiguration` — 400 with per-field issues, or a resolved configuration.
3. `buildAuditReport` — `ReportError` ⇒ 422 (the file). Anything else ⇒ **500, logged**;
   it used to return 422 and tell the user to re-export a perfectly good CSV while a
   server bug went unrecorded.
4. One payload is built, and that same object is served, stored and rendered to PDF.
   A PDF request no longer writes a second database record.
5. Bytes are decoded by BOM: UTF-16LE/BE are detected rather than mangled into the
   misleading "No campaign column found".

`GET /api/v1/config` serves the registry; `GET /api/v1/config/availability` answers what
will and will not be benchmarked **before** a file is uploaded, so the form can say
Pakistan has no comparison data while the user is still choosing.

---

## 4. The audit assembler — `engines/audit-report.ts`

Ordering matters and is deliberate:

```
parse → analyze → detect → recommend → compare → grade
```

Findings come from the data. Recommendations come from findings. Benchmarks are matched
separately and may be entirely absent. The grade is last because it needs to know which
benchmarks were *verified*.

The API's top-level `findings` array is a **view** of the detection output
(`toLegacyFindings`), not a second engine. `analyze.ts` no longer produces findings at
all.

---

## 5. Benchmark matching — `backend/src/benchmarks/`

The rule that does not bend: **market and platform are never relaxed.** Every tier draws
from `inScope`, a list built once by an equality filter on market + platform + metric, so
no code path can widen it. Industry and campaign type may be relaxed, and when they are,
`MatchPrecision` records it.

```
exact → industry → campaign_type → platform_market → unavailable
```

Confidence gates what a number may be used for:

| Confidence | Shown | Scored |
|---|---|---|
| `verified` | yes | yes |
| `indicative` | yes, flagged | **no** |
| `insufficient` | no — it is a record of a gap | no |

Money metrics (`cpc`, `cpm`, `cpa`) additionally require a known, matching currency.
Ratio metrics do not: a CTR means the same thing in every currency.

**Pakistan is deliberately empty.** The one Pakistan source with a disclosed method
states on its own page that its figures are a modeled aggregate rather than measured
data; the remaining published ranges disagree by two orders of magnitude. A Pakistan
record cannot be written without inventing a value, so none is, and `diagnoseMiss`
reports `no_benchmark_for_market`.

---

## 6. Data model

`BenchmarkRecord` carries market, platform, industry, campaign type, metric, value,
currency (required for money metrics, null for ratios), source id, confidence and dataset
version. `BenchmarkSource` carries name, URL, publication date, collection period,
methodology, sample size, market, platform, confidence and notes. Nothing is inferred to
fill a gap: a missing field means the record is unusable, not that we supply a plausible
value.

Records from different sources are never averaged into an artificial industry figure.
Attribution travels with every number shown.


---

## 7. Source adapters — `backend/src/sources/`

An adapter turns some input into an `AdDataset`. The analysis engines read only
`AdDataset`, so adding the Google Ads API later means writing one adapter rather than
teaching the metrics, detection, benchmark and grading engines a second input shape.

**Only `csv_upload` is implemented.** The other `DataSourceKind` values are declared in
the contract so the union need not change later. Nothing registers them, `getAdapter`
throws for them, and there is no stub pretending otherwise — a fake adapter would make
the system look finished and fail at the first real credential.

```ts
getAdapter('google_ads_api')
// Error: No adapter is implemented for source "google_ads_api".
//        Implemented sources: csv_upload.
```

### The canonical model — `contracts/canonical.ts`

| Type | Carries |
|---|---|
| `AdDataset` | account + campaigns + provenance + ingestion (+ the CSV parse, see below) |
| `CanonicalAccount` / `CanonicalCampaign` | identity, platform, market, currency and its source, industry, subcategory, reporting period, **observed** values and **derived** metrics kept apart |
| `SourceProvenance` | source kind, adapter version, reference, ingestion time, **fingerprint of the exact input bytes** |
| `IngestionReport` | rows seen / accepted / dropped-as-totals / flagged, columns, delimiter, headers, preamble, issues |
| `AnalysisStamp` | engine, rule registry, benchmark dataset and config versions, plus the input fingerprint |

`observed` and `derived` are separate fields on purpose. A report must be able to say
which of its numbers it was given and which it worked out.

**Honest scope:** the detection engine still reads the CSV-shaped `ParsedReport`, so
`AdDataset.report` is carried alongside the canonical campaigns. A future non-CSV adapter
will not supply one, and `buildAuditReport` throws rather than analysing nothing. That
remaining coupling is recorded in `KNOWN_LIMITATIONS.md`, not hidden.

---

## 8. Reproducibility

Every report is stamped:

```json
{ "engineVersion": "2.0.0", "ruleRegistryVersion": "1.0.0",
  "benchmarkDatasetVersion": "2026.1", "configVersion": "2026.12.1",
  "sourceAdapter": "csv@1", "inputFingerprint": "587a31eb24a23fd3…" }
```

Without this, "the grade changed" has no answer: the dataset, the rules, the
configuration or the input could each have moved and nothing recorded which. The
fingerprint is a hash of the exact bytes analysed, so identical input provably stamps
identically and changed input provably does not.

`ENGINE_VERSION` bumps when analysis output changes for unchanged input — a new rule, a
changed threshold, a different formula — and not for refactors that cannot move a number.
`CONFIG_VERSION` tracks the registry separately, so a benchmark that disappears because an
industry was re-slugged is distinguishable after the fact from an engine change.


---

## 9. History and ML readiness — `backend/src/history/`

Structures and interfaces for future historical analysis. **Not wired into the request
pipeline**, deliberately: there is no observation store, and computing an observation only
to discard it would make the product look as though it keeps history. `observationsFromDataset()`
is the seam, and nothing calls it.

Two design decisions worth knowing:

- **Identity is a pluggable strategy chain**, not a hardcoded rule, with every failure mode
  documented and tested — including the one a CSV always lands on: a renamed campaign looks
  like a new one, and its old series simply stops. A CSV with no declared key is *refused*
  rather than given a generated one.
- **An observation is identified by (entity, period, source), not by the file's fingerprint.**
  Google stamps export time into its preamble, so re-pulling the same October produces
  different bytes every time. Keying on the fingerprint would double-count that month. A
  second pull carrying different numbers is recorded as a restatement — newest wins,
  superseded values retained.

Trend, change-point, anomaly, forecast, clustering and prediction each have a declared
result type and return an explicit `insufficient_history` or `not_implemented` state. None
returns a number. Minimum-observation thresholds are data, and every one that is a
judgement rather than arithmetic says so in the reasoning the caller receives.

See `HISTORICAL_AND_ML.md`.
