# Golden fixtures — SYNTHETIC DATA

> **EVERY CSV IN THIS DIRECTORY IS SYNTHETIC.**
> The numbers were written by hand to exercise specific code paths. They are
> **NOT real industry research**, not a sample of any real advertising account,
> and not an observation about any market, vertical or platform. Nothing here
> may be quoted, published, averaged, or used as a benchmark. The only real
> research in this repository lives in `src/benchmarks/seed-data.ts`, where
> every figure carries a source.
>
> The spec (§11.H) requires this label. Do not remove it, and do not add a
> fixture to this directory without adding it to the table below.

Every expectation in `tests/golden.test.ts` is **hand-calculated** — the
arithmetic is written out in a comment beside each literal. No value here was
copied from what the implementation happened to return. If a hand-calculated
number and the implementation disagree, the implementation is the thing under
suspicion.

Every fixture configuration is built through `resolveConfiguration`, so no test
can assert against a configuration the product would have rejected.

| File | Scenario | What it guards |
| --- | --- | --- |
| `01-google-search-clean.csv` | Google Search, clean account | A healthy account produces **zero** findings and **zero** data warnings. The broadest false-positive guard in the suite. |
| `02-google-multi-campaign-type.csv` | Google account spanning Search, Shopping, Display, Video and Performance Max | A real Google download: two preamble lines above the header, quoted thousands separators, and a `Total: account` row that must be dropped. The totals row once doubled every headline number. |
| `03-meta-awareness.csv` | Meta awareness — impressions, reach, frequency, no conversions | `Reach`/`Frequency` are read but never summed; a missing conversions column is a missing measurement, not a zero; `HIGH_CPC` files at `info` when no conversion data can judge it. |
| `04-meta-conversion.csv` | Meta conversion — `Results` + purchase conversion value | Meta's own header spellings map onto the canonical fields; a named industry is never answered with a cross-industry benchmark. |
| `05-restaurant-food.csv` | Restaurant / food business | Spend concentration at **exactly** the 50% threshold. |
| `06-automotive-sales.csv` | Automotive **sales** | Concentrated spend that is *earning its share* is NOT flagged. The `automotive-for-sale` benchmark is used, never the parent or the cross-industry figure. |
| `07-automotive-repair.csv` | Automotive **repair** | The repair subcategory resolves to its own record (CTR 5.56) — not the sales record (8.28) and not `other` (6.64). This is the shipped "6.64% under an Automotive heading" bug. |
| `08-ecommerce.csv` | E-commerce, Shopping campaign type | Campaign type relaxes to the `industry` tier while the industry is still honoured. A real ROAS exists and still has no benchmark. |
| `09-lead-generation.csv` | Lead generation, conversions but no value column | ROAS stays `null` and never becomes `0`. Two internal comparisons land exactly on their cutoff and must not fire. |
| `10-missing-conversions.csv` | No conversions column at all | With **no industry selected**, a cross-industry figure IS offered — labelled `other` at `platform_market` precision. That is the honest half of the asymmetric relaxation policy. |
| `11-zero-conversions.csv` | Conversions column present, all zeros | `0` is a measurement and is benchmarked; CPA is `null` because the denominator is zero, not `0` and not `Infinity`. |
| `12-concentrated-spend.csv` | Highly concentrated spend (87% in one campaign) | Concentration IS reported when the dominant campaign returns less than the rest. |
| `13-profitable-high-cpc.csv` | Profitable account with a high-CPC campaign | **False-positive guard.** A campaign paying 4x the account's cost per click must NOT be flagged while its return on ad spend beats the rest of the account. |
| `14-currency-mismatch-pkr.csv` | PKR export against USD benchmarks | Money metrics come back `currency_mismatch`; rate metrics still compare. The currency is read from `Amount spent (PKR)` only because the uploader stated none. |
| `15-insufficient-data.csv` | A handful of columns, tiny volumes | Coverage falls below `MIN_COVERAGE_FOR_SCORE`, so no headline grade is published and the report says why. |
