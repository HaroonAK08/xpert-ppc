# Known Limitations

What this product cannot tell you, and why. Every entry is a real gap, not a disclaimer.
Where a gap could have been papered over with a plausible number, it was not.

---

## 1. Benchmark coverage

### 1.1 Pakistan has no benchmarks at all

Not an oversight. The research was done and is recorded in `BENCHMARK_SOURCES.md`:

- The one Pakistan source with a disclosed methodology (Adbenchly) states on its own page
  that its country figures are *"a modeled aggregate (cross-industry baseline ×
  per-country × per-industry multipliers), **not raw measured data**"* and advises
  treating them as directional. It discloses no sample size of any kind.
- Every other result found was an agency blog post with no sample, no period and no
  method, and the published ranges are irreconcilable — **PKR 5 to PKR 825 for the same
  metric**.
- DataReportal's *Digital 2026 Pakistan*, the most rigorous Pakistan dataset located,
  publishes audience reach only and no advertising costs.

A Pakistan record cannot be written without inventing a value, so none is. The source is
registered with `confidence: 'insufficient'` to record that we looked. Selecting Pakistan
gives you your own figures, findings, recommendations and grade — only the industry
comparison is withheld, and the report says why.

**Consequence:** for a Pakistani account, the CSV Performance Grade is scored from
internal signals only, and benchmark-based categories report `basis: 'unavailable'`.

### 1.2 Two metrics are never available

`cpm` and `roas` have no benchmark record in any market, platform or industry. The
WordStream Google report and both LocaliQ Facebook samples publish neither. Your own CPM
and ROAS are calculated and shown; they are simply never compared.

### 1.3 Only two campaign types are represented

Every Google record is `search`; every Meta record is `social`. There is no Display,
Video, Shopping or Performance Max benchmark. A Display campaign's CTR is structurally
different from a Search campaign's, so a Google Display account is compared against
Search figures only if its campaign type is left unstated — and `MatchPrecision` records
that the campaign type was relaxed.

### 1.4 Coverage by industry (market `global_us`)

| Industry key | Google Ads | Meta Ads |
|---|---|---|
| animals-pets | ctr, cpc, conversionRate, cpa | ctr, cpc |
| apparel-fashion-jewelry | ctr, cpc, conversionRate, cpa | ctr, cpc |
| arts-entertainment | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| automotive-for-sale | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| automotive-repair-service-parts | ctr, cpc, conversionRate, cpa | ctr, cpc |
| b2b-services | ctr, cpc, conversionRate, cpa | ctr, cpc |
| beauty-personal-care | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| career-employment | ctr, cpc, conversionRate, cpa | conversionRate, cpa |
| dental | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| ecommerce | ctr, cpc, conversionRate, cpa | ctr, cpc |
| education | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| finance-insurance | ctr, cpc, conversionRate, cpa | ctr, cpc |
| furniture | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| health-fitness | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| healthcare | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| home-services | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| industrial-commercial | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| legal-services | ctr, cpc, conversionRate, cpa | ctr, cpc |
| other (cross-industry) | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| personal-services | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| real-estate | ctr, cpc, conversionRate, cpa | ctr, cpc |
| restaurants-food | ctr, cpc, conversionRate, cpa | ctr, cpc |
| sports-recreation | ctr, cpc, conversionRate, cpa | ctr, cpc, conversionRate, cpa |
| travel | ctr, cpc, conversionRate, cpa | ctr, cpc |

Market `pakistan`: **nothing, for either platform.**

### 1.5 The source data has caveats of its own

- The Google figures are labelled "Google Ads" but the report repeatedly says *"Google and
  Microsoft Ads"* — **Microsoft Advertising search campaigns are blended in.**
- The published figures are **medians**, not means, stated verbatim by the source. A
  median is the right choice for skewed advertising data, but it is not an average and
  should not be described as one.
- `global_us` is named for what the sample is: **US-collected**. Calling it "global" would
  misrepresent it.
- The Meta *leads* sample is thin — 452 campaigns across 14 categories, as few as **4 per
  category**. The methodology is sound; the category-level figures are not robust.
- The Meta leads page states a collection window ending *"June 30, 2028"*, which is in the
  future and inconsistent with its own traffic sample. Recorded as `2026-06-30` with the
  defect noted; the figures themselves were read as published.

---

## 2. Currency

Cost benchmarks are published in **USD only**. A cost metric is compared only when the
account's currency is stated AND matches. We do not convert: a conversion needs a rate and
a date, and inventing either would be the fabrication this product exists to avoid.

Selecting a market does **not** imply a currency. If you do not state one, your cost
figures are shown exactly as your file reports them and are not compared.

Ratio metrics (CTR, conversion rate, ROAS) are unaffected — they mean the same thing in
every currency.

---

## 3. What a campaign-level CSV cannot show

The grade is of the uploaded export, not of the account. No CSV of campaign rows can
reveal:

- search terms and wasted spend
- keyword-level performance, match types, Quality Score
- impression share and lost impression share
- ad strength, creative-level performance, creative fatigue
- audience, placement, device and time-of-day breakdowns
- landing page behaviour, form errors, checkout failures
- bidding strategy and budget pacing
- what the account counts as a "conversion" — two accounts reporting the same conversion
  rate may be counting entirely different events

The grade therefore reports its **coverage**: the share of total scoring weight that could
actually be scored. Below a 40% floor no headline grade is issued at all, because a letter
derived from a mostly-empty export reads as a verdict on the account rather than on the
file.

---

## 4. Conversion definitions are not comparable across platforms

Google "conversions" are whatever the account is configured to count. Meta "results"
depend on the campaign objective — a traffic campaign will never report a purchase.
Benchmarks are never shared across platforms for this reason, and the per-platform meaning
of each metric is recorded in `config/metrics.ts`.

---

## 5. Reporting period

Read from the file when the file states one (a date column, or Meta's reporting-start/end
columns), otherwise taken from what you state, otherwise reported as **unknown**. No
default window is assumed.

Ambiguous dates are refused rather than guessed: `03/04/2026` is March 4th to an American
and April 3rd to nearly everyone else, and picking one would state a fact we do not have.

---

## 6. Operational limits

- Upload limit 5 MB (configurable via `MAX_UPLOAD_MB`).
- Parsing is synchronous; a file at the size limit occupies the event loop for roughly
  half a second. There is a row cap, and it fails with an explanation rather than
  degrading.
- Saved reports expire after 30 days, and a report whose JSON exceeds the storage limit is
  reported as unsaved rather than appearing to save and not.
- Reports are stored only when MongoDB is configured; without it the analysis still runs
  and the "open this report again" link is simply absent.

---

## 7. Data sources

**Only CSV upload is implemented.** `DataSourceKind` declares `google_ads_api`,
`meta_marketing_api` and `historical_store` so the union need not change when an adapter
is written, but nothing registers them and `getAdapter` throws by name:

```
getAdapter('google_ads_api')
→ Error: No adapter is implemented for source "google_ads_api".
          Implemented sources: csv_upload.
```

There is no stub, no mock and no placeholder that behaves like an empty file. A fake
adapter would make the system look finished and fail at the first real credential.

**Remaining coupling:** the detection engine still reads the CSV-shaped `ParsedReport`
rather than the canonical campaigns, so `AdDataset.report` is carried alongside them. A
future non-CSV adapter will not supply one, and `buildAuditReport` throws rather than
analysing nothing. Decoupling detection from `ParsedReport` is the work that must happen
before the first API adapter, and it is not done.

---

## 8. History and machine learning

The product analyses **a single snapshot**. One upload, one reporting period, no history.

- No trend, change-point, forecast, clustering or prediction feature is available, because
  none of them can be honest on one observation.
- The historical data structures and capability interfaces exist, with explicit
  minimum-observation thresholds, and every capability below its threshold returns an
  explicit insufficient-history result rather than a plausible number.
- **No model is trained. No model is evaluated. No training data exists.** Any claim
  otherwise would be fabrication. `HISTORICAL_AND_ML.md` records what data would be
  required before any of it could be justified.
- Historical observations are never mixed with a current snapshot without explicit date
  alignment; misaligned or overlapping periods are refused rather than coerced.
- **None of `src/history/` is wired into the request pipeline**, because there is no
  observation store to write to. Calling it from the analyze route would compute an
  observation, discard it, and make the product look as though it keeps history. A test
  walks `src/` and fails if anything outside `src/history/` imports it.

Full detail, including per-capability training requirements and nine advertising-specific
data-leakage risks: **`HISTORICAL_AND_ML.md`**.

---

## 9. Confidence is qualitative, not calibrated

Findings and recommendations carry `high` / `medium` / `low`, not a percentage. A number
would imply a calibration nobody performed — there is no labelled outcome data against
which these could be scored.

The levels derive from what kind of number a rule fired on, not from a judgement typed
next to a sentence. Consequently **no recommendation that compares a campaign against its
own account's average can reach high confidence**, however many campaigns corroborate it:
an internal ratio comparison against a threshold we chose is capped at medium by
construction. Every high-confidence recommendation in the library is about the data
(missing tracking, impossible values, duplicate rows), not about performance.

---

## 10. The grade is not comparable across markets

The same file can grade **B 81 in Pakistan and D 62 in Global/US**.

Both are honest. Pakistan has no benchmarks, so only internal categories score and the
headline reflects those alone; the US run additionally scores benchmark categories that
this account underperforms. The missing benchmark costs *coverage* (1.00 → 0.55), never
score — that is verified by test, and an excellent account scores 100 without benchmarks
against 92 with them.

But a reader comparing two reports would reasonably conclude "we are doing better in
Pakistan", which is not what the number says. **A grade is only comparable to another
grade computed over the same categories.** The coverage figure beside it is the warning,
and a coverage of 0.55 next to a letter is easy to under-weight.

This is a live design question, not a settled one. The options are to suppress the letter
entirely below full coverage, to label it explicitly as scored on internal signals only,
or to leave it and rely on the coverage figure. It currently does the last.

---

## 11. Over half the detection engine is numbers we chose

The rule registry classifies every threshold, and the census is checkable at runtime:

| kind | count |
|---|---|
| `internal_heuristic` | **15** |
| `mathematical` | 10 |
| `hard_constraint` | 3 |
| `statistical` | 1 |
| `published_benchmark` | **0** |

Nothing in the detection engine is benchmark-backed. Every `*Multiplier` — "below half the
account's CTR", "more than twice the account's CPA" — is a number we picked because it
seemed reasonable, not one derived from data. They are labelled `internal_heuristic`
throughout, which is why no finding resting on one can reach high confidence, and why
every such finding carries the internal-comparison caveat.

This is a real limitation of the product, not a documentation nicety. Calibrating those
fifteen numbers against outcome data is the single largest available improvement to
analytical quality, and it requires data the product does not yet collect.

---

## 12. Deliberately absent

- **No LLM anywhere in the calculation, scoring, matching or decision pipeline.** Every
  number in the report is arithmetic on your file or a cited benchmark record.
- **No projected outcomes.** Recommendations never predict a percentage improvement or
  promise a result. This is enforced by a test asserting the static recommendation copy
  contains no digits at all.
- **No cross-market, cross-platform or cross-industry borrowing.** When an industry was
  named and only a broader figure exists, the comparison is withheld rather than relabelled.
