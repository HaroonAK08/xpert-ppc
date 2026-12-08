# Historical Analysis and ML Readiness

**No model is trained. No model is evaluated. No model is accurate. There is none.**

The product analyses one snapshot: one CSV, one reporting period, no history. This
document describes the structures that would make history possible, states exactly which
of them do anything today, and sets out what would have to be collected before any
statistical or machine-learning feature could be justified.

Everything below that says "not implemented" means not implemented. Nothing here is a
roadmap commitment and nothing here is in the product.

---

## 1. Status, bluntly

| | State |
|---|---|
| History stored anywhere | **None.** No store, no table, no collection, no file. |
| Observations ever persisted | **Zero.** |
| Accounts with more than one period | **Zero.** The product has never seen a second period for anything. |
| Labelled training examples | **Zero.** `LABELLED_TRAINING_EXAMPLES = 0` in `backend/src/history/analysis.ts`. |
| Models trained | **Zero.** |
| Models evaluated | **Zero.** |

### What IS implemented

In `backend/src/history/`, fully implemented and tested:

- **Entity identity** — pluggable strategies for account and campaign keys, each carrying
  its own strength and its own written-down failure modes (`identity.ts`).
- **Date periods and the alignment rule** — construction, overlap detection, calendar-month
  versus equal-length alignment, gap reporting, and refusal of everything else
  (`period.ts`).
- **Observations, deduplication and series** — observation identity, restatement recording,
  series construction that refuses incomparable input, and series operations that are safe
  on sparse data (`observation.ts`).
- **Freshness and incremental-sync metadata** — a stated freshness policy, a sync cursor
  with a restatement window, and a planner that refuses to invent a backfill start
  (`freshness.ts`).
- **Minimum-observation requirements as data** — one table, per capability, each entry
  carrying its threshold, its unit, whether the number is arithmetic or a judgement call,
  the reasoning for it, and what blocks the capability (`capabilities.ts`).
- **Period-over-period change** — the one analysis that is real arithmetic on measured
  values (`analysis.ts`).
- **Dataset → observations** — the seam where a snapshot would become history
  (`ingest.ts`).

### What is implemented but NOT CONNECTED

**All of it.** Nothing in `backend/src/history/` is imported by any route, engine, adapter
or contract. The request path does not call it. `tests/history.test.ts` contains a test
that walks `backend/src/` and asserts that no file outside `src/history/` imports it, so
this paragraph cannot quietly stop being true.

This is deliberate. There is no history store, so calling `observationsFromDataset()` from
`routes/analyze.ts` would compute an observation, drop it, and leave the product looking
as though it kept history. A disconnected module that says it is disconnected is honest; a
connected module that discards its own output is not.

### What is NOT implemented

Trend analysis, change-point detection, statistical anomaly detection, forecasting,
campaign clustering and performance prediction. Each has a declared interface and a
declared result type. Each implementation returns a refusal — `insufficient_history` when
the data is too thin, `not_implemented` when it is not. None of them returns a number, and
a test asserts that none of their results carries a `value`, `points`, `anomalies` or
`changePoints` key.

---

## 2. Identity: the hard part

A CSV export carries no account id, and campaign names are text the advertiser can change
at any time. Identity is therefore a **strategy**, recorded on every key it produces, not a
fact.

### Account strategies

| Strategy | Strength | In default chain | What it uses |
|---|---|---|---|
| `account_declared_key` | stable | yes | A key the operator asserts, scoped to platform |
| `account_platform_id` | stable | yes | The platform's own account id, scoped to platform |
| `account_name_fallback` | fragile | **no** | The account name, scoped to platform and market |

The declared key is tried **before** the platform id. When both exist and disagree, the
operator is asserting that these reports belong to one client, and overriding that would
split a history they deliberately joined — for instance after an account was recreated
under a new id.

Every account key is scoped to the platform. One advertiser's Google and Meta accounts are
not one account: a Google Search CTR and a Meta link CTR are different quantities (see
`backend/src/config/metrics.ts`), so merging their series would produce an average of two
different measurements.

### Campaign strategies

| Strategy | Strength | In default chain | What it uses |
|---|---|---|---|
| `campaign_declared_key` | stable | yes | An operator-declared key, scoped to the account key |
| `campaign_platform_id` | stable | yes | The platform campaign id, scoped to the account key |
| `campaign_normalized_name` | fragile | yes (last) | The NFKC-normalised, lowercased name, scoped to the account key |

### Failure modes, stated and tested

1. **A renamed campaign looks like a new campaign.** Under `campaign_normalized_name`,
   renaming "Brand - Exact" to "Brand Exact (2026)" ends one series and starts another.
   Nothing detects it; the old series simply stops. This is the failure mode a CSV always
   lands on, because CSV exports rarely carry campaign ids.
2. **Two campaigns named "Brand" collide unless the account scope separates them.** Every
   campaign key is prefixed with its account key, so two different accounts each running a
   "Brand" campaign get different keys. The collision therefore moves up one level: it
   happens when the ACCOUNT key is ambiguous.
3. **A name-derived account key is not an identity.** `CanonicalAccount.name` is the
   upload's filename. Two unrelated advertisers who both upload `report.csv` would share a
   key and their histories would merge into one meaningless series. That is why
   `account_name_fallback` exists, is marked fragile, and is **not** in the default chain.
4. **Two campaigns named "Brand" inside ONE account are one key.** The account scope
   separates different accounts, not duplicates within one.
5. **Case and spacing are deliberately merged.** "Brand  Exact" and "brand exact" are one
   campaign, because exports differ in whitespace for no reason anyone intended. This is
   the only merging the module does. There is no fuzzy or edit-distance matching, because
   that would quietly fuse two genuinely different campaigns.
6. **A CSV with no declared key is refused outright.** `resolveAccountIdentity` returns
   `unresolvable` rather than generating a key. A generated key would make every upload a
   new entity, and the history would grow without ever comparing anything.

The strategy list, their strengths and their failure modes are available as data from
`describeIdentityStrategies()`, so a report can print them next to any trend they enable
and this document cannot drift away from the code.

---

## 3. Date alignment

Historical observations must not be mixed with current snapshots without an explicit
alignment decision. `alignPeriods()` makes that decision and **refuses rather than
coercing**.

Refused:

- **Unequal lengths.** A 30-day window against a 28-day one is not scaled, pro-rated or
  trimmed. Each of those produces a number that looks like a measurement and is not one.
- **Overlapping periods.** Two rolling "last 30 days" exports taken a fortnight apart share
  a fortnight of spend. Subtracting one from the other double-counts it.
- **Exact duplicates.** Reported separately from overlap, because two reports for one
  period are a deduplication question, not a comparison.
- **Impossible dates.** `2026-02-30` is rejected rather than rolled forward into March.
- **Reversed ranges.** Refused rather than swapped, because swapping silently accepts a
  transposition bug and makes the result right by accident.

Accepted, with the rule it matched recorded on the result:

- `equal_length` — every period covers the same number of days.
- `calendar_month` — every period is one whole calendar month. These are deliberately NOT
  treated as equal length. January is 31 days and February 28, so a February-to-January
  comparison of **total** spend is about 10% apart before any budget moves. Rates are
  unaffected; totals are not. `PeriodOverPeriodChange.unequalCalendarLength` flags it.

Gaps do **not** fail alignment. A missing month is a hole in the record and is reported as
one; it does not make the months either side incomparable. `seriesCoverage()` reports how
many whole periods are missing, and returns `null` rather than a rounded guess when a gap
is not a whole number of periods.

---

## 4. Observation identity and deduplication

An observation is one entity, one metric set, one date range, one source, with provenance.
Its identity is:

```
observationId = sha256(entityKey, period.start, period.end, sourceKind)
```

**The file fingerprint is deliberately NOT part of it.** Google Ads stamps the export time
into the preamble, so pulling October twice produces two different fingerprints for one
October. Keying on the fingerprint would store both, and October's spend would appear twice
in every total. Re-ingesting one period from one source can therefore only ever replace,
never add.

The consequence is that a second pull of October may carry **different numbers**, and
usually does: ads platforms backfill conversions for days or weeks after the fact. That is
a **restatement**, not a duplicate. The newest reading wins, and the superseded values,
both fingerprints and both timestamps are kept in a `Restatement` record, so "the October
CPA in last month's report was 42 and is now 38" has an answer.

`derived` can only ever be `deriveMetrics(observed)`, because `makeObservation()` is the
only constructor and computes it. A hand-built observation with a plausible CTR typed in
beside mismatched totals is a fabricated measurement, and the constructor is how that is
prevented structurally rather than by review.

One period supplied by two **different** source kinds produces two different ids, and
`buildSeries()` then refuses the pair as a duplicate period. Reconciling a CSV against an
API for the same month is an unsolved problem and is refused rather than guessed.

---

## 5. Minimum-observation requirements

From `backend/src/history/capabilities.ts`. `arithmetic` means the number follows from the
operation and there is nothing to argue about. `judgement` means a defensible choice that
someone else could reasonably make differently — every one of those is labelled, in the
code and in the text the caller receives, because an unlabelled judgement call reads as a
finding.

**None of these thresholds was fitted to data. There is no data.**

| Capability | Minimum | Unit | Basis | Implemented |
|---|---|---|---|---|
| Period-over-period change | 2 | observations | arithmetic | **yes** |
| Trend | 6 | observations | judgement | no |
| Change-point detection | 8 | observations | judgement | no |
| Statistical anomaly detection | 12 | observations | judgement | no |
| Forecasting | 24 | observations | judgement | no |
| Campaign clustering | 20 | **campaigns** | judgement | no |
| Performance prediction | 500 | **labelled examples** | judgement | no |

The minimum counts **usable** points for the metric in question, not observations in the
series. A six-month series whose ROAS is null in four months has two ROAS points, and a
threshold checked against six would let a two-point forecast through.

### Why each number

**Period-over-period — 2, arithmetic.** Subtraction takes two operands. With two aligned,
non-overlapping periods the change is arithmetic on measured values: no model, no
distribution, no assumption about what happens between them. It is the only capability
here the data genuinely supports.

**Trend — 6, judgement.** With three points one unusual month dictates the slope entirely;
six leaves a single outlier outvoted. Six is not derived from anything — it is the smallest
count at which a line is not simply a drawing of the two endpoints. Even at six, monthly
advertising data confounds trend with season: six months ending in December is a Christmas
slope, not a trajectory. *Blocked by:* no stated model. A slope needs a fitting method (OLS
is wrong for a series with one outlier; Theil–Sen is more defensible) and a significance
test, and both need to be chosen and written down rather than picked by whoever implements
it.

**Change-point — 8, judgement.** The test compares the segment before a candidate point
with the segment after it. Below four points a side the variance estimate for a segment is
dominated by its own sampling error, so the test finds a "change" wherever the shorter side
happens to be quiet. Eight is the floor that allows four and four; it is not a count at
which the test becomes reliable. *Blocked by:* no stated model and no stated false-positive
rate. Any change-point method needs a null hypothesis to reject, and an advertising series
violates the usual ones — independent, identically distributed, constant variance — on
every count.

**Statistical anomaly — 12, judgement.** Flagging an outlier means estimating dispersion,
and the standard error of a standard deviation from under a dozen points is large enough
that the band is effectively arbitrary: the threshold would move as much as the data does.
Twelve also gives a daily series fewer than two weekly cycles, which is still not enough —
advertising is strongly day-of-week seasonal, so a daily detector needs cycles, not points.
*Blocked by:* no stated dispersion model and no seasonality handling. A z-score on a
weekly-seasonal series flags every Sunday.

Not to be confused with the **detection engine**, which is implemented and shipped. Those
are rule-based statements about one snapshot ("this campaign spends and converts nothing").
This is a statistical claim about a value being unusual relative to its own history, which
needs a distribution the product has never observed.

**Forecast — 24, judgement.** On a monthly series, 24 points is two annual cycles: the
minimum at which annual seasonality can be estimated at all rather than assumed away, and
even then from exactly two observations of each month. This is a floor for the arithmetic
to be possible, not a count at which a forecast becomes trustworthy. *Blocked by:* no
validation. A forecast that has not been checked against held-out periods is a chart, not a
prediction, and there are no held-out periods because there are no periods.

**Clustering — 20, judgement, counted in campaigns.** Clustering here is cross-sectional,
not temporal. Below roughly twenty campaigns the assignments change when any single
campaign is removed, which makes them a description of the noise. An account with five
campaigns is better served by listing the five. *Blocked by:* no stated distance metric and
no stated scaling. Clustering campaigns on raw CPA and impressions clusters them on
impressions, because impressions are three orders of magnitude larger; the scaling decision
**is** the result, and it has not been made.

**Performance prediction — 500, judgement, and a floor for a toy.** 500 labelled
entity-periods from accounts that do not share periods is roughly the point at which a
held-out test set of 100 is large enough for an accuracy figure to have a confidence
interval narrower than the effect being claimed. The product has zero.

---

## 6. ML readiness, per prospective capability

Everything in this section is prospective. None of it exists.

### 6.1 Performance prediction (e.g. next period's CPA)

**Target variable.** Next period's CPA for one campaign — `cost ÷ conversions` over the
following aligned period. Undefined when the campaign has zero conversions, which is common
and must be handled as a separate case rather than imputed. A more tractable framing is a
binary target ("will next period's CPA exceed this period's by more than X%") because it
sidesteps the undefined denominator; the framing has not been chosen.

**Training data source.** A history store that does not exist, populated by
`observationsFromDataset()`, which nothing calls. Every row would be one
(entity, aligned period) observation plus the next period's outcome.

**Feature definitions.** Lagged, period-aligned values of the five measured totals
(impressions, clicks, cost, conversions, conversion value) and the rates derived from them,
plus structural attributes (platform, campaign type, market, industry, campaign count,
share of account spend) and calendar features (month, quarter). Every feature must be
"as of" the end of the feature period and may use nothing recorded after it.

**Minimum sample.** 500 labelled entity-periods as an absolute floor; realistically
thousands, across hundreds of distinct accounts, spanning 18–24 months, with consistent
conversion definitions. The product has zero of each.

**Data-leakage risks specific to advertising data.** These are not hypothetical; each one
has an obvious wrong implementation that would look like it worked:

1. **Conversion-derived features predicting conversions.** CPA is `cost ÷ conversions` and
   conversion rate is `conversions ÷ clicks`. Using either as a feature for a
   conversion-based target leaks the target directly. ROAS and conversion value leak it
   almost as badly. Any conversion-derived feature must come from a strictly earlier period
   than the target.
2. **Temporal leakage.** Random k-fold cross-validation over time-ordered rows lets the
   model see November while predicting October. Splits must be forward-chaining in time,
   never random.
3. **Cross-account period overlap.** Two accounts in the same industry and market in the
   same month share macro shocks — an auction change, a holiday, a platform algorithm
   update. If one is in training and the other in test for the same month, the test score
   is partly memorisation of that month. Split by time **first**, then by account.
4. **Entity leakage across splits.** The same campaign appearing in both training and test
   at different periods leaks its own level. Group-split by account, not by row.
5. **Restatement leakage.** Historical conversions are fully backfilled; a fresh period's
   are not. A model trained on mature data and applied to immature data sees a different
   distribution and will systematically underpredict conversions at serving time. Features
   must be snapshotted "as of" a stated maturity, which is exactly what the restatement
   record in `observation.ts` would make possible.
6. **Label-definition leakage across accounts.** "Conversions" means whatever each account
   configured it to mean — a purchase in one, a page view in another. A cross-account model
   trained on raw conversion counts learns conversion-tracking configuration, not
   performance.
7. **Circular features.** Feeding the product's own grade or benchmark comparison in as a
   feature is circular: both are derived from the same metrics the model is predicting.
8. **Currency and market mixing.** Cost features in mixed currencies, or converted at
   today's rate rather than the period's, inject an exchange-rate signal that has nothing to
   do with the account.
9. **Selection bias (not leakage, but it invalidates the same claims).** A free grader
   attracts accounts their owners already suspect are underperforming. A model trained on
   them does not describe advertising accounts; it describes accounts whose owners were
   worried. Any accuracy claim must state this population.

**Train/validation/test strategy.** Forward-chaining time splits with a held-out final
window that is never touched during development, combined with grouping by account so no
account appears in two splits. A gap period between training and test, long enough to cover
the restatement window, to avoid training on data that would not have been available at
prediction time.

**Evaluation metrics.** MAPE is unusable here — CPA is undefined at zero conversions and
unbounded near it. MAE on a log scale, or sMAPE, for continuous targets; for a binary
framing, AUC plus precision and recall at the operating threshold the product would
actually use. For any interval, **measured empirical coverage**: an 80% interval must
contain the truth 80% of the time on held-out data, or the interval is decoration.

**The baseline that must be beaten.** Three, all of them on the same held-out set:

1. **Naive persistence** — next period equals this period. On advertising series this is
   extremely hard to beat, and most published improvements over it disappear under a proper
   time split.
2. **The account's own trailing median** over the available history.
3. **The industry benchmark the product already ships**, which costs nothing and is already
   sourced and versioned.

A model that does not beat all three, out of sample, on the stated population, must not
ship. "Beats a constant" is not a baseline.

**Model versioning.** A model id, a semantic version, a trained-at timestamp, a fingerprint
of the training set and a feature-schema version, all stamped into the existing
`AnalysisStamp` alongside `engineVersion`, `ruleRegistryVersion` and
`benchmarkDatasetVersion`. Without that, "the prediction changed" has no answer, which is
the same reason `AnalysisStamp` exists at all.

**Drift monitoring.** Feature drift (population stability or a KS test on each input
against the training distribution), label drift, and rolling out-of-sample error against
the same three baselines. A kill switch that falls back to the benchmark comparison when
the rolling error stops beating naive persistence. None of this is possible without a store.

**Confidence calibration.** Reliability curves on held-out data, measured interval coverage
for continuous targets, Brier score plus isotonic or Platt scaling for a binary target.
Recalibration on a schedule, because advertising auction dynamics are non-stationary and a
calibration fitted in one quarter does not hold in the next.

### 6.2 Forecasting

Same target family and same leakage risks, with two additions. Seasonality cannot be
estimated from fewer than two full cycles, and backtesting must be **rolling-origin**: fit
on everything up to period *t*, forecast *t+1*, advance, repeat. A single train/test split
on a time series reports one draw from a distribution and reads as an accuracy figure.
Intervals are mandatory, and their coverage must be measured, not assumed from the model's
own standard errors.

### 6.3 Statistical anomaly detection and change-point detection

Both need a stated null model, and the obvious ones do not fit advertising data: it is
day-of-week and month-of-year seasonal, heteroscedastic (variance scales with spend), and
subject to deliberate step changes (a budget was raised) that are not anomalies at all. The
evaluation problem is worse than the modelling one: there are no labelled anomalies, so
"accuracy" would have to be assessed by whether a human agreed, and that is an annotation
project before it is a modelling one.

### 6.4 Clustering

Unsupervised, so there is no target and no held-out score — which makes it the easiest
capability to ship and the easiest to ship meaninglessly. It needs a stated distance
metric, a stated scaling (the scaling IS the result), and a stability check: clusters that
change when 10% of campaigns are resampled are a picture of noise. Labels like
"underperformers" must come from the shipped rules, not from the cluster index, or the
product will be naming groups it cannot define.

---

## 7. How much data would be needed, and what there is

| To justify | Needs | Has |
|---|---|---|
| Period-over-period for one account | 2 aligned periods, stored | 0 stored periods |
| Trend for one account | 6 aligned periods | 0 |
| Anomaly detection for one account | 12 aligned periods, plus a seasonality model | 0 |
| Forecasting for one account | 24 aligned periods, plus rolling-origin backtests | 0 |
| Clustering within one account | 20 campaigns in one period, plus a stability check | available per upload; no stated metric or scaling |
| Any cross-account model | ~500 labelled entity-periods minimum, realistically thousands across hundreds of accounts over 18–24 months, with consistent conversion definitions | 0 accounts, 0 periods, 0 labels |

**There is no persistence layer for observations.** `backend/src/models.ts` stores finished
reports for 30 days so a user can reopen one; it stores no observations, no entity keys and
no series, and the records expire. Building history means building a store first, and the
store means asking users to declare an account key, because a CSV cannot supply one.

Collecting that data is not a sprint. At a monthly cadence, a single account reaches the
trend threshold in six months and the forecasting threshold in two years, and that is for
an account that uploads every month without renaming anything.

---

## 8. What would have to happen, in order

1. An observation store, and a way for a user to declare an account key. Without the key
   there is no identity; without identity there is no series.
2. `observationsFromDataset()` called from the analysis path and its output persisted —
   which is the point at which this module stops being disconnected.
3. Period-over-period surfaced in the report, for the users who have two aligned periods.
   This is the only capability the arithmetic supports, and it is implemented and tested
   already.
4. Everything else, only after the relevant threshold in §5 is genuinely met by real
   stored data, with the blocking question in that entry answered first.

Shipping any of step 4 before step 1 would mean inventing the data. That is the one thing
this product does not do.
