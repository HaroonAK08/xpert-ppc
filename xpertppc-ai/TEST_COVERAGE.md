# Test Coverage

**209 → 741 tests**, all passing. Twelve files. Every number below was read from a real
`npx vitest run`, not estimated.

| File | Tests | Covers |
|---|---:|---|
| `parse-report.test.ts` | 178 | CSV ingestion |
| `benchmarks.test.ts` | 144 | Taxonomy, matching cascade, comparison, dataset integrity |
| `detection.test.ts` | 134 | All detection rules, platform parity, suppression |
| `recommendations.test.ts` | 119 | Recommendation library, platform and industry dialects |
| `grading.test.ts` | 75 | Scoring model, coverage, reproducibility |
| `configuration.test.ts` | 34 | The configuration matrix (new) |
| `audit-report.test.ts` | 24 | Five-layer assembly, reporting period, currency |
| `analyze-route.test.ts` | 11 | HTTP contract, validation, one-engine guarantee |
| `analyze.test.ts` | 7 | Weighted account metrics |
| `seo.test.ts` / `ai.test.ts` / `keywords.test.ts` | 15 | Unrelated tools, unchanged |

---

## A. Configuration (`configuration.test.ts`, 34)

- **Drift guards.** Every `benchmarkKey` the taxonomy offers exists in the dataset; every
  dataset industry is reachable from the taxonomy. The automotive bug fails the first;
  the twelve unreachable verticals fail the second.
- An industry with subcategories has no benchmark key of its own.
- No alias resolves to two industries; no industry id is shadowed by another's alias.
- **Reject-not-substitute**, parameterized over market, industry, currency, platform and
  campaign type — including a missing market and `<b>x</b>` as a currency.
- Unselected industry and currency are accepted as supported states, with notices.
- **No market infers a currency** — asserted for every market, plus a structural check
  that no market definition carries one.
- Automotive rejected without a subcategory, accepted with either, resolving to that
  subcategory's key.
- **Configuration preserved end to end** over a 9-case matrix (markets × platforms ×
  industries × subcategories × currencies), asserting the report never names a market
  nobody selected.
- Pakistan cases: no benchmark, no source quoted, no benchmark-based grade category.
- A query on one platform never returns a value only the other platform holds.
- The served registry matches the server's, including subcategories and Pakistan's
  coverage reason.

## B. Benchmarks (`benchmarks.test.ts`, 144)

Parameterized over `INDUSTRY_DEFINITIONS` × platforms × metrics, run against the **real**
dataset — a fixture cannot reproduce a taxonomy/dataset disagreement.

- Every industry/platform pair either matches at exact/industry precision or is explicitly
  unavailable. **No industry silently receives a cross-industry number.**
- Cross-industry fallback is refused when an industry was supplied, and permitted when one
  was not — both branches tested. Mutation-tested: flipping the policy flag produces 15
  failures, so the tests bite rather than pass vacuously.
- Market and platform isolation iterated over the whole dataset.
- Currency: unknown, mismatched, matching (case-insensitive), and ratio metrics exempt.
- Dataset integrity: records load (not the empty register), every record cites a source
  that exists, money records state a currency and ratio records do not, no Pakistan record
  exists to fall back on, and the metadata validator passes on shipped data and fails on a
  deliberately malformed fixture.

## C. CSV ingestion (`parse-report.test.ts`, 178)

Twelve totals-row spellings including `Total: account` and `Grand total`, plus four
legitimate "Total …" campaign names that must survive. Ragged rows in both positions.
Thirteen decimal-format cases including the European `1.234,56` and the genuinely
ambiguous `1.234` (which returns null, not a guess). Eleven currency values. Real-shaped
Google export with preamble; real-shaped Meta export with `Amount spent (PKR)`. Duplicate
headers. `clicks > impressions` and `conversions > clicks`. Negative values. Hex, binary
and exponent literals. The full null/zero boundary table. Four delimiters. BOM and UTF-16.
Row and byte caps. All pre-existing date behaviour, including `03/04/2026` still refused
and Feb 30 still refused.

## D. Detection (`detection.test.ts`, 134)

- **Platform parity** — every rule under both platforms, asserting no Google-only term
  appears in a Meta finding and vice versa, across title, explanation, evidence and
  limitations. Runs the recommendations engine's blocklist as well as its own, so the
  authoritative vocabulary lives in one file. Mutation-verified.
- A high-ROAS campaign with a high CPC is **not** flagged.
- A dominant but profitable campaign is **not** flagged for concentration.
- Self-exclusion: a three-campaign fixture proves the reference is the weighted rest
  (5.05%), not the mean of the others (7.50%).
- Each suppression pair: the cause fires, the symptom does not.
- Tiny-sample campaigns do not trigger rate rules.
- Negative cost never produces a share above 100%.
- `INVALID_NUMERIC_VALUES` on cost, conversions and conversion value.
- Both code-mapping tables asserted against the recommendation library, in both
  directions.

## E. Recommendations (`recommendations.test.ts`, 119)

- Per-platform, per-field blocklist across all five business models, with fixtures that
  carry **realistic limitations** — the previous fixture set `limitations: []`, which is
  why the pass-through leak was green in CI.
- Pass-through guard: throw under test, drop in production, violations recorded.
- Industry dialects: transactional / lead-generation / local-footfall / mixed / unknown,
  with drift tests that fail the build if a registry industry is unclassified or a
  classification goes stale.
- **Anti-fabrication:** the static copy block contains zero digits. Re-verified by
  character scan over the library, and `moneyAtStake` asserted never printed.
- Unknown platform throws; unknown finding code drops.

## F. Grading (`grading.test.ts`, 75)

Eight realistic fixtures: strong, average, **weak-with-complete-data** (coverage 1.0,
score < 45, letter F — a low grade must be reachable only from real bad performance, not
a thin file), weak-without-benchmarks, incomplete, minimal, invalid.

- Missing metric ⇒ `null` and `unavailable`, never 0, and its weight leaves the
  denominator.
- `indicative` benchmarks produce output **identical to no benchmark at all**;
  `insufficient` ignored; `verified` wins over an `indicative` listed first.
- Coverage is weight-based: the regression fixture is exactly 0.55, proven ≠ 3/5.
- Reproducibility: double-run deep equality and byte-identical JSON on all eight fixtures.
- Every score an integer 0–100 or null; band seams continuous; every band edge asserted.
- The grade never claims to measure account health; the scope note names each platform's
  own diagnostics and never the other's.

## G. Report and HTTP (`analyze-route.test.ts`, `audit-report.test.ts`, `analyze.test.ts`)

- Unknown market and industry rejected with the offending field named; unselected industry
  accepted with a notice; automotive without a subcategory rejected; unrecognised currency
  rejected.
- Both findings arrays agree — they are one engine's output, served twice.
- Account CTR weighted (3.22%), comparison against the weighted rest (4.37%), and the
  unweighted mean (2.90%) absent from the entire payload.
- Reporting period read from a Day column, from Meta's reporting-start/end columns, taken
  from the uploader when stated, and left unknown otherwise. Ambiguous dates refused.
- Pakistan end to end: no benchmark value, no source quoted, no benchmark-based grade
  category.

---

## What is NOT covered

Stated plainly rather than implied by a percentage.

- **No browser/E2E suite.** The frontend has no automated tests. It was verified by
  production build, typecheck, and manual HTTP checks against the running app. Component
  behaviour — stale-state invalidation, the subcategory select, per-field error rendering
  — is **not** regression-protected.
- **No coverage instrumentation.** Counts above are tests, not line or branch coverage.
- **No load or concurrency testing.** Parse timings were measured once by hand.
- **No MongoDB integration tests.** Storage paths are exercised only through the live API;
  the oversize-report guard is unit-level.
- **PDF rendering is checked for bytes and content type, not layout.** Nothing asserts the
  document reads correctly.
- **The benchmark data itself cannot be tested for truth** — only for internal
  consistency, attribution and metadata completeness. Whether WordStream's median CTR for
  dental is correct is outside what any test here can establish.
