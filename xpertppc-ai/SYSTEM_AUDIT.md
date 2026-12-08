# XpertPPC Ads Grader — System Audit

Audit date: 2026-12-06. Every defect below was **reproduced by execution**, not inferred
from reading. Where a number is quoted, it was measured.

Baseline before this work: 209 tests passing, backend `tsc` clean, Next.js production
build clean. A green suite is what made several of these defects survive — see A2.

---

## A. Structural defects

### A1. Two industry taxonomies, drifted
The browser shipped its own list of 13 industries (`src/lib/reports.ts`). The backend
shipped a different list of 13 (`backend/src/benchmarks/taxonomy.ts`). The benchmark
dataset carried **24**. Nothing checked that any of the three agreed.

Two consequences, both reproduced:

- **`automotive` was selectable and had no record.** The matching cascade relaxed to its
  `platform_market` tier and answered with the cross-industry `other` figure (CTR 6.64%).
  The report printed that number under an "Automotive" heading. The number was real; the
  label was false.
- **Twelve verticals that DO have data were unreachable** — animals-pets,
  apparel-fashion-jewelry, arts-entertainment, beauty-personal-care, career-employment,
  furniture, health-fitness, industrial-commercial, personal-services, sports-recreation,
  and the two automotive subcategories. Their users silently received the cross-industry
  figure too.

Verified by running `findBenchmark` for all 13 taxonomy industries × 2 platforms: 12
returned `industry` precision with a correctly matching record; `automotive` returned
`platform_market` with `record.industry === 'other'`.

### A2. The test suite ran against an empty benchmark dataset
`backend/src/benchmarks/index.ts` loaded `seed-data.ts` and `sources.ts` through
`require()` inside a `try/catch`, left over from when those files were still being
authored. Under Vitest's ESM runner `require` is undefined, the catch swallowed it, and
the register came back empty. **Every test that believed it was exercising real benchmark
behaviour was exercising the empty-dataset path.** Fixed before the rest of this work
began; four guard tests now fail loudly if the dataset stops loading.

### A3. Two rules engines in one product
`analyze.ts` generated findings with its own thresholds while `detection.ts` generated
findings with different ones. Both were served in the same response. The PDF rendered the
legacy list. One upload could be told its CTR was below a 2.90% account average on paper
and below a 3.22% one on screen — the same account, described two ways, because one path
averaged per-campaign percentages and the other divided totals.

### A4. The same arithmetic in three files
`analyze.ts`, `detection.ts` and `grading.ts` each carried private copies of the summing
and rate helpers, each with its own hardcoded constants:

| Computation | analyze.ts | detection.ts | grading.ts |
|---|---|---|---|
| per-campaign + account totals | own `sum`/`percent`/`summarize` | own `sumField`/`percent`/`statsFor` (line-for-line identical) | — |
| "spent with no conversions" | own predicate | own predicate | own predicate |
| spend concentration | hardcoded `0.5` | `DETECTION_THRESHOLDS` | own `0.5` |
| low CTR vs account | hardcoded `0.5` and `100` | thresholds table | — |
| zero-impression campaigns | — | 3 conditions | `audit-report.ts`: 1 condition (different answer) |

Tuning a detection threshold changed the audit findings but not the PDF, not the legacy
findings, and not the grade.

### A5. Invalid configuration was silently substituted
`auditContextFrom` coerced an unknown market to `global_us` and an unknown industry to
`null`. A typo in an API call produced a confident report about a market nobody asked
for, with nothing in the output saying so. Reproduced: `market=mars` → 200 with
`global_us`.

### A6. `currency` was never validated despite a comment claiming it was
Reproduced: posting `currency=<b>x</b>` returned 200 with `"currency":"<b>x</b>"`,
persisted and rendered in the report scope table and interpolated into money strings.

---

## B. CSV ingestion

### B1. Totals rows doubled every number — CRITICAL
The filter was `!/^total$/i.test(name)`, which catches only the bare word "Total".
Google Ads writes **`Total: account`**. Also uncaught: `Total: campaigns`,
`Total: all but removed campaigns`, `Grand total`, `Totals`, and every localised form.

Measured on a realistic file:

```
parsed : impressions 36000, clicks 1160, cost 1300, conversions 60
truth  : impressions 18000, clicks  580, cost  650, conversions 30
```

Exactly 2×, plus a phantom campaign named "Total: account" in the campaign table which
then deterministically tripped the spend-concentration rule at 50% — because a totals row
is by definition half of a doubled total. Grade came back F/59. Ratios (CTR, CPA, ROAS)
survived because numerator and denominator both doubled, which is what made this hard to
notice. The repo's own sample file used the one spelling that worked.

### B2. Columns were detected from the first data row, not the header
`detectColumns(Object.keys(records[0]))`. With `relax_column_count: true`, a row shorter
than the header yields an object with fewer keys, so **one ragged line silently deleted
Clicks/Cost/Conversions for the entire report** — and they were then reported as missing
columns. Google Ads exports routinely emit short separator rows.

### B3. European decimals produced a silent 1000× error
`1.234,56` → `1.23456`; `5.000,00` → `5`. A confident wrong number, with no warning.

### B4. Only `$` was stripped from money values
`Rs 1,234`, `PKR 500`, `£1,234.56`, `€500`, `₹` all became `null`. For Pakistan — a
first-class market in this product — a `Rs 1,234` cost column yielded null on every row;
cost displayed as a dash; and because the *column* was recognised, no `missing_cost`
warning was emitted. The user got a blank with no stated reason.

### B5. No real Meta export's cost column was recognised
Meta always writes `Amount spent (USD)` / `Amount spent (PKR)`. The alias list hardcoded
only `cost (usd)`. Verified against real Meta Ads Manager headers: `recognized` lacked
`cost` entirely, so Cost, CPC, CPA and ROAS all rendered as `—`. The parenthesised suffix
is also the one place an export states its currency, and it was discarded rather than
read.

### B6. Real Google Ads exports were rejected with a false message
An unmodified download begins with a title/date-range preamble. `columns: true` consumed
it, and the user got *"No campaign column found. Export the report with a Campaign column
and try again."* — which is untrue; the file has one.

### B7. Impossible data was accepted and benchmarked
`clicks > impressions` (500/10 → CTR 5000%) and `conversions > clicks` (500/5 → 10,000%)
both passed and were rendered and compared against benchmarks as if real.

### B8. Other
`0x10` → 16, `0b11` → 3, `1e5` → 100000 coerced; accounting negatives `(1,234)` → null;
UTF-16 and Latin-1 files died with the B6 message; semicolon/tab delimiters unsupported;
negative `conversions`/`conversionValue` unchecked; `frequency` detected then discarded.

### B9. Synchronous parsing with no row cap
Measured: 5 MB (109,227 rows) blocks the event loop for **570 ms**; a 60,000-campaign
file took 777 ms for the full audit and produced an **18.9 MB JSON response** — past
MongoDB's 16 MB document limit, so the save failed and was swallowed, and the "open this
report again" link silently never appeared.

### B10. The catch-all blamed the user for server bugs
Any non-`ReportError` — a TypeError in grading, a Mongo failure — returned
`422 "The file could not be read as CSV. Export it again from the ad platform."`
Nothing was logged.

---

## C. Detection engine

### C1. Entirely platform-blind
The only occurrence of "platform" in 776 lines was a header comment. `buildDetectionInput`
received `platform` and read only `currency`. Google-only vocabulary was emitted into Meta
reports: *"Ad relevance and Quality Score are not visible in this export"*, *"Display,
Video and Performance Max CTRs…"*, *"by day, device, network or ad group"*, *"keyword
intent"*, *"keywords, search terms, ad creatives…"*. A Meta advertiser was told to check
their Quality Score.

### C2. Those strings leaked into Meta recommendations
`recommendations.ts` passes finding limitations through verbatim. The test meant to catch
this was blind because its fixture set `limitations: []`. **The product's central safety
claim — that Google and Meta advice is kept strictly apart — was false in production and
green in CI.**

### C3. "the rest of this account" was false
The account average was computed over all rows **including the campaign being judged**.
The campaign holding most of the spend is therefore compared against itself and is nearly
unflaggable — the case where flagging matters most.

### C4. No performance guards
`HIGH_CPC_VS_ACCOUNT` and `SPEND_CONCENTRATION` read the metric alone; `roas`, `cpa` and
`conversions` were on the same object and unread. The account's most profitable campaign
was reported as a problem for paying more per click, or for being large.

### C5. Misfires
- A 50/50 two-campaign account flagged **both** campaigns for concentration.
- A negative cost row deflated the total so a title could read *"takes 200% of account
  spend"*.
- The same share printed as "62%" in the title and "61.50%" in the evidence.
- `HIGH_CPA_VS_ACCOUNT` had no campaign-level volume floor: 3 clicks and 1 conversion
  could be flagged as expensive.
- `SPEND_NO_CONVERSIONS` had no minimum spend: $1.20 fired at `high` severity.

### C6. Duplicate and contradictory findings
Confirmed pairs that fire together on one cause: IMPRESSIONS_NO_CLICKS + LOW_CTR;
SPEND_NO_CONVERSIONS + LOW_CONVERSION_RATE; SPEND_NO_CONVERSIONS + IMPRESSIONS_NO_CLICKS;
and NEGATIVE_VALUES + SPEND_CONCENTRATION, where one finding says the totals are
unreliable and the other quotes a share derived from those same totals as fact.

### C7. An unsupported statistical claim
*"At this impression volume that is unlikely to be chance"* — no significance test; the
threshold is a hand-set 1000.

---

## D. Recommendation engine

### D1. `industry` was declared and never read
Passed in by the orchestrator, silently discarded. Consequences in literal shipped copy:
a restaurant was told about *"checkout failures"*; every industry was told *"For
ecommerce, confirm the purchase value is sent…"*.

### D2. Missing Meta overrides
`LOW_CONVERSION_RATE_VS_ACCOUNT` had no Meta title or problem override and said
"conversion rate" / "convert a share of their clicks", although the same file carefully
overrode both for `LOW_CTR` and `HIGH_CPA`.

### D3. What was already sound
The anti-fabrication guarantee held: the entire static copy block contains **zero
digits** — no percentage, no amount, no timeframe, no promise. `moneyAtStake` is used
only as a sort tiebreak and never printed. This is the strongest part of the codebase and
was preserved.

---

## E. Grading

Audited for: missing-data-as-zero, unverified benchmarks influencing scores, coverage
computed over categories rather than weight, float drift reaching the UI
(`37.99603174603175` had previously been observed), and reproducibility. Findings and
fixes are recorded in `ARCHITECTURE.md` § Grading.

---

## F. Report and frontend

### F1. The product's real findings were never rendered — CRITICAL
The API returned both `findings` (3 crude legacy rules) and `audit.findings` (14 rich
findings with evidence tables and explicit limitations). Grep of the entire frontend:
`audit.findings` was referenced **nowhere**. The honest core of the product was computed
on every request, serialised into every response, persisted to MongoDB, and dropped on
the floor. Severe findings that exist only as findings — NEGATIVE_VALUES
(*"every total and rate that includes these rows is wrong until the file is corrected"*),
INVALID_NUMERIC_VALUES, CLICKS_NO_IMPRESSIONS — were invisible to every user.

What was shown instead: three one-liners printing the raw enum as a label (`high.`,
`medium.`).

### F2. Stale results survived a configuration change
Changing market from Global/US to Pakistan left the entire rendered report on screen.
The page then displayed two contradictory configurations at once — the form at the top
saying Pakistan, the scope table further down saying Global/US. Swapping the CSV file did
the same.

### F3. `downloadPdf` sent no configuration
It appended only the file. Consequences: the PDF was generated from whatever file was in
the input *now*; server defaults silently applied, so a Pakistan/dental/PKR analysis
downloaded as a Global-US/no-industry/no-currency PDF; the whole analysis re-ran; a
second 30-day database record was written that the user never saw; a network failure
rejected into nothing; and the PDF contained none of the grade, benchmarks,
recommendations or scope note.

### F4. `response.json()` awaited before `response.ok`
Any non-JSON error body — an nginx 502 page, a proxy 413 — threw `SyntaxError` first, so
the user saw `Unexpected token '<', "<html>..." is not valid JSON`.

### F5. Benchmark match precision was computed and never displayed
A `platform_market` (cross-industry) match looked identical to an `exact` one.

### F6. The saved-report page was thinner than the live one
6 metric tiles against 9, while its own comment claimed parity.

---

## Severity summary

| Rank | Defect | Consequence |
|---|---|---|
| 1 | B1 totals rows | Every absolute number doubled |
| 2 | F1 findings never rendered | The product's substance invisible to users |
| 3 | C1 + C2 platform leak | Meta advertisers told to check Quality Score |
| 4 | A1 taxonomy drift | Cross-industry figure printed under an industry heading |
| 5 | A2 empty dataset in tests | Benchmark behaviour untested while appearing tested |
| 6 | B2 ragged-row column loss | Whole columns silently dropped from a report |
| 7 | A3 + A4 duplicate engines | One account described two ways in one document |
| 8 | B5 Meta cost column | Cost metrics blank on every real Meta export |
| 9 | F2 + F3 stale state | Numbers read under a configuration that did not produce them |
| 10 | C3–C6 detection misfires | Profitable campaigns reported as problems |
