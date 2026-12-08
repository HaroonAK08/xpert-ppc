# Stability, Accuracy & Reliability Upgrade — Implementation Plan

The plan as executed, in dependency order. Phases 1 and 2 had to land first because
everything else imports them.

---

## Phase 1 — One configuration source (orchestrator)

**Why first:** three industry lists existed (browser 13, backend 13, dataset 24) with
nothing keeping them in step, and every engine imported its vocabulary from a different
place.

- `backend/src/config/` — markets, platforms, industries (+subcategories), metrics,
  currencies, and `resolveConfiguration`.
- `contracts/audit.ts` re-exports instead of redeclaring.
- `benchmarks/taxonomy.ts` reduced to a shim over the registry.
- `AuditContext` carries resolved ids **and labels**, so no layer looks up its own.
- `GET /api/v1/config` and `GET /api/v1/config/availability` serve the registry to the
  browser, replacing its private copy.
- Two drift tests make the taxonomy and dataset unable to disagree.

## Phase 2 — One calculation layer (orchestrator)

**Why second:** detection, grading and analyze each had private copies of the same
arithmetic with independently hardcoded constants.

- `backend/src/engines/metrics.ts` — weighted aggregation, null-preserving sums,
  `summarizeExcluding`, clamped `share`, `differencePct`.
- `analyze.ts` rewritten on top of it and **stripped of its own rules engine**.
- Findings now come from one engine; the legacy `findings` array is a view of it.

## Phase 3 — Engines, in parallel (one owner per file)

| Owner | Files | Mandate |
|---|---|---|
| Benchmarks | `benchmarks/{matching,comparison,index}.ts` | Surface match precision; refuse a cross-industry figure when an industry was named; subcategory awareness; dataset metadata validator. |
| CSV | `engines/parse-report.ts` | Totals rows, header-driven column detection, decimal formats, currency symbols, real Google/Meta headers, impossible data, row cap. |
| Detection | `engines/detection.ts` | Platform awareness, self-exclusion, performance guards, suppression of duplicate findings. |
| Recommendations | `engines/recommendations.ts` | Platform isolation at the boundary, industry/business-model relevance, Meta overrides. |
| Grading | `engines/grading.ts` | Documented weights and bands, weight-based coverage, reproducibility, no missing-as-zero. |
| Frontend | `src/**` | Render the real findings, kill stale state, fix the PDF path, consume the registry. |

Strict file ownership, no two agents in one file, integrated continuously by the
orchestrator.

## Phase 4 — Integration and the test matrix (orchestrator)

- Route rewritten: reject-don't-substitute, 400 with per-field issues, 500+log for server
  faults, one payload served/stored/PDF'd, no duplicate save on PDF, BOM-aware decoding,
  filename sanitised.
- `report-pdf.ts` renders the whole audit instead of the legacy findings.
- `tests/configuration.test.ts` — the parameterized matrix: taxonomy↔dataset drift,
  reject-not-substitute, configuration preserved end to end across markets × platforms ×
  industries × currencies, platform isolation, and the served registry.

## Phase 5 — Independent QA (orchestrator)

Adversarial re-review of the agents' own claims, full suite, typecheck, production build,
and live end-to-end verification against the running stack.

---

## Rules held throughout

- Never fabricate a benchmark, source, sample size, date or outcome.
- Missing data stays missing. Never silently converted to zero.
- Never borrow across market, platform, industry, campaign type, conversion definition or
  currency.
- Invalid configuration is rejected with a message, never replaced with a working one.
- No LLM anywhere in the calculation, scoring or decision pipeline.
- Preserve working functionality; change it only where a defect was demonstrated.
