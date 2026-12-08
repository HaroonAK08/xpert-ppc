# XpertPPC Lead Engine — Progress

Master record of decisions, completed work, tests and open issues.
Maintained by the orchestrator. Agents append to their phase section; they do not
edit decisions or contracts.

## Agreed architecture (locked)

| Area | Decision |
|---|---|
| Runtime / language | Node 20+, TypeScript (strict, `noUncheckedIndexedAccess`) |
| Framework | Express 4 |
| Database | MongoDB + Mongoose 8 |
| Validation | Zod 4 (as middleware, returns every field error) |
| Queue | `JobQueue` interface — Mongo adapter now, BullMQ later |
| Mail | `MailProvider` interface — SMTP now, Resend later |
| Auth | Own JWT + own API keys. Secrets NOT shared with the agency API |
| Logging | Pino, with PII redaction |
| Testing | Vitest + supertest + mongodb-memory-server |
| Architecture | Modular monolith |
| Location | `website-xpertppc/lead-engine/` (non-workspace, own lockfile) |

### Standing rules
- `src/contracts/` is orchestrator-owned. Agents import, never redeclare.
- One owner per module. Reviewers do not rewrite another agent's files.
- Port 4100 (4000 is the toolkit API, 5000 the agency API).
- Local Redis must use **6380** — 6379 is taken by another project's container.
- No claim of completion without executed tests.

---

## Phase 0 — Foundation ✅ COMPLETE

**Agent:** orchestrator (not delegated — 9 interdependent files; parallelising
them would have produced drift, not speed).

**Files created (19)**
- `package.json`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `.gitignore`, `.env.example`
- `src/config/env.ts` — zod-validated, fails at boot with every problem listed
- `src/core/errors.ts` — `AppError` + 7 typed subclasses
- `src/http/respond.ts` — the single `{data,meta}` / `{error:{code,message}}` envelope
- `src/infra/logger.ts` — pino with redaction of email/phone/ip/auth headers
- `src/infra/db/connection.ts` — connect, disconnect, state
- `src/http/middleware/{request-id,error-handler,validate}.ts`
- `src/http/routes/health.ts` — `/health` (liveness), `/ready` (readiness)
- `src/app.ts`, `src/server.ts` — wiring + graceful shutdown
- `src/contracts/{enums,events,queue,mail,auth,index}.ts`
- `tests/setup.ts`, `tests/unit/contracts.test.ts`, `tests/integration/health.test.ts`

**Decisions made in Phase 0**
1. **Database is required**, unlike the toolkit API which returns 503 and discards
   the lead. A lead engine that silently loses leads is worse than one that refuses
   to start.
2. **Base tsconfig includes `tests/`.** Both existing backends exclude tests from
   typecheck, which lets type errors hide in them.
3. **Validation returns all field errors.** The agency API discards everything
   after `issues[0]`.
4. **`MAX_EVENT_DEPTH = 5`** guards automation loops. The existing engine has no
   such guard.
5. **Own `UNSUBSCRIBE_SECRET`**, separate from `JWT_SECRET` — the agency backend
   signs unsubscribe HMACs with its JWT secret, so one leak compromises both.

**Verification (executed, not assumed)**
- `tsc --noEmit` → exit 0
- `vitest run` → **8/8 passing** (2 files)
- Server boots, connects to `xpertppc_leads`, `/ready` → `{ready:true,database:"connected"}`
- 404 returns the envelope with a `requestId`
- CORS: allowed origin gets `Access-Control-Allow-Origin`; disallowed origin gets none
- Graceful shutdown on SIGINT/SIGTERM

**Caught during the phase:** the env validator rejected an invalid `LOG_LEVEL`
in the test setup — the guard working as intended on its author.

**Acceptance criteria: PASSED** (starts ✅, env validation ✅, Mongo ✅, logging ✅,
health ✅, one error format ✅, compiles ✅)

---

## Phase 1 — Lead Core and Activity ✅ COMPLETE

**Agents:** Core Backend Engineer (lead module), Activity & Event Engineer
(activity + outbox). Disjoint file sets; `app.ts` and `src/contracts/` stayed
orchestrator-owned throughout. Integration written by the orchestrator.

**Files (21 new)**
- `src/modules/lead/*` — model (7 indexes), repository, service, routes, schemas, serialize
- `src/modules/activity/*` — append-only model, service, routes, serialize
- `src/modules/event/*` — outbox model + store (append/claimBatch/markDone/markFailed)
- `src/wiring/lead-side-effects.ts` — the seam joining all three (orchestrator)
- `tests/` — lead.service (32), lead.api (21), activity.service (12), event.store (14), phase1.wiring (6)

**Verification (executed)**
- `tsc --noEmit` → exit 0 · `tsc -p tsconfig.build.json` → exit 0
- `vitest run` → **93/93 passing, 7 files**
- Live server: created a lead, changed status, read the timeline, got the outbox rows

**Live proof**
```
email    live.test+x@googlemail.com   (emailNormalized folds to livetest@gmail.com)
status   new / qual unreviewed        (independent axes)
timeline ['status_changed','lead_created']  meta {page:1,pageSize:25,total:2}
outbox   lead.created:pending, lead.status_changed:pending
validation_error → email, source      (multiple field errors in ONE response)
```

**Bugs caught during the phase**
1. **Sparse unique index on `dedupeKey`** — a sparse index skips *absent* fields, not
   `null` ones. Writing `dedupeKey: null` made every keyless event collide, so only
   the first was ever stored. Would have been a silent "events stop firing after the
   first" failure in production. Found by the agent's own concurrency test.
2. **`tests/unit/contracts.test.ts` failed typecheck** — orchestrator's bug: `scopes`
   needed `readonly ApiKeyScope[]`. I had run `tsc` *before* writing that test and
   never re-ran it, so PROGRESS.md claimed "exit 0" while the build was red. The
   Activity agent proved ownership by moving its own files aside and re-running.
   Process fix: typecheck runs after every phase, not once at the start.
3. **`findByIdAndUpdate` bypasses `pre('validate')`** — the repository re-derives
   `emailNormalized`/`phoneNormalized` on update. Without it, dedupe silently rots
   for any lead that changed address.

**Contract changes made by the orchestrator (agents requested, I decided)**
- Added `lead_deleted` to `ACTIVITY_ACTIONS` and `lead.deleted` to `EVENT_NAMES` —
  a deletion that leaves no trace makes the audit log unreliable as evidence.
- Moved `EVENT_STATUSES` into `contracts/events.ts`. Kept **separate from
  `JOB_STATUSES`**: an outbox row is a fact awaiting dispatch, a job is work a
  worker was asked to do. Different terminal states, so collapsing them would
  couple two lifecycles that need to diverge.
- `EventPayloads['lead.created'].sourceDetail` is now required — the model always
  stores a string, so optionality was a lie.

**Design decisions worth keeping**
- `LeadUpdateInput` omits status/qualification/ownerId at the **type** level, and the
  update schema is `strictObject`. `PATCH {status}` is an explicit 400 pointing at the
  dedicated endpoint — independence enforced by the compiler, not by convention.
- Side-effect failures are swallowed and logged at `error`. The hook runs after the
  write commits; throwing would turn a successful create into a 500 whose retry
  creates a duplicate lead.
- Gmail dedupe folds dots/`+` for Google domains only (incl. `googlemail.com`). Dots
  are significant elsewhere; folding everywhere would merge different people.
- Activity immutability is enforced by pre-hooks on update/delete in both middleware
  forms. The one sanctioned delete path drops to the native driver so the bypass
  cannot be reached by an ordinary caller.

**Acceptance criteria: PASSED** — create/retrieve/update/assign ✅, axes independent
✅ (asserted on re-read records, both directions), activity on every change ✅,
activity cannot be silently overwritten ✅, tests cover the business rules ✅

## Phase 2 — Lead Capture — PLANNED (contract fixed by orchestrator)

The toolkit form (`xpertppc-ai/src/components/lead-form.tsx`) currently POSTs to
the toolkit API on :4000, which drops the lead when Mongo is unset. It is mounted
on three pages with `sourceTool` = `google-ads`, `meta-ads`, `website-seo`.

**Field mapping into the engine** (fixed now so the capture agent does not invent it):

| Form field | Lead field |
|---|---|
| `name`, `email`, `company`, `message` | same |
| `service` | `customFields.service` |
| `sourceTool` | `sourceDetail` |
| — | `source` = `'toolkit'` |
| — | `meta.ip` / `meta.userAgent` / `meta.referer` from the request |
| — | `consent.marketing` = false until an explicit opt-in exists |

**Decision:** capture does NOT set `consent.marketing = true`. The current form has
no consent checkbox, so claiming consent would be fabricating it. Marketing
sequences will refuse these leads until a checkbox is added — correct behaviour,
and visible rather than silent.

**Migration:** the toolkit keeps its existing endpoint until the engine capture
route passes tests, then the form is repointed via a new `NEXT_PUBLIC_LEAD_ENGINE_URL`.
No toolkit functionality is removed before the replacement is proven.

## Phase 2 — Lead Capture ✅ COMPLETE
## Phase 3 — Queue Infrastructure ✅ COMPLETE
## Phase 5 (foundation) — Mail, Suppression, Eligibility ✅ COMPLETE

**Agents:** Security+Capture, Infrastructure+Reliability, Email Infrastructure.
Three ran in parallel on disjoint file sets; `app.ts` and `contracts/` stayed
orchestrator-owned.

**Verified at integration:** `tsc --noEmit` exit 0 · `vitest run` **379/379 passing**

### Security findings fixed (found by agents, decided by orchestrator)
1. **Consent could be bypassed.** `consentAllows` rejects only the literal `'none'`,
   but `consent.basis` was an unconstrained `string` defaulting to `''`. A row with
   `marketing:true` and an empty basis would have PASSED the consent check and been
   marketable. Fixed at the schema: `enum: CONSENT_BASES`. The mail module also keeps
   a boundary adapter for rows written before the fix.
2. **`consent.source` was promised but dropped.** The contract recorded WHICH form
   carried the opt-in; the model silently discarded it. Consent evidence that cannot
   say where consent was given is not evidence. Added through model → repository →
   serializer.
3. **JWT `alg:none` forgery** — the verifier pins HS256 rather than reading `alg`
   from the token header. Proven with a forged token.
4. **Idempotency race** — check-then-create left a window where two simultaneous
   retries both created a lead. Replaced with an atomic `$setOnInsert` upsert that
   reserves the key before the lead exists.

### Contract changes (orchestrator)
- `JobQueue` gained `stats()` and `recoverStuck()` — observability on the interface,
  so it does not require the concrete adapter.
- `JOB_STATUSES` dropped `'failed'`: no adapter writes it; a job retries (`pending`)
  or exhausts attempts (`dead`). `stats()` was reporting a bucket that could never fill.
- `recoverStuck()` returns `{released, dead}` rather than a total — an operator needs
  to know how many were retried versus given up on.
- `DENY_REASONS` gained `sequence_disabled`; `OutboundEmail` gained `headers`.

### Durability proven by mutation testing
The queue agent reintroduced both bugs to confirm its tests are load-bearing:
- `dedupeKey: null` restored → sparse-index test failed with a real `E11000`
- atomic claim replaced with find-then-update → concurrency test failed with
  "job was handled 2 times"
A live worker was also killed mid-job; the orphaned lease recovered on reboot and
SIGTERM drained cleanly.

### Deliberate trade
`attempts` increments **at claim**, not at failure. A SIGKILLed worker still consumes
an attempt — that wastes a retry on an innocent crash, but guarantees a job that kills
its worker cannot cycle forever.

## Phase 4 — Automation Engine — source landed, tests in flight
## Phase 5 (sequences) — IN PROGRESS
## Phase 6 — Reporting — IN PROGRESS

## Phase 7 — External Integration Boundary ✅ COMPLETE (orchestrator)

No live CRM adapter ships. Writing one against an API we hold no credentials for
would be untested code pretending to be a feature. What ships is the SEAM.

**Files:** `src/contracts/integration.ts`, `src/modules/integration/{identity.model,
registry,sync.service,index}.ts`, `tests/integration/integration.boundary.test.ts` (12 tests)

**Design**
- **Source of truth is the internal lead.** A remote system is a replica.
- `ExternalIdentity` is its OWN collection, not a field on Lead: a lead can live in
  several remotes at once, and removing an integration must not rewrite lead data.
  Unique on `(leadId, provider, accountRef)` AND on `(provider, accountRef,
  externalId)` — proven by a test that races two pushes and asserts one mapping.
- `IntegrationLeadView` is narrower than `LeadRecord` **on purpose**: `meta.ip`,
  consent evidence and the activity trail are not a third party's business, and a
  type that cannot express them cannot leak them. A test asserts their absence.
- **Checksum skip** — an unchanged lead is not re-pushed, so a sweep over thousands
  of records does not hammer a third-party rate limit.
- **Conflict policies**: `local_wins` (default, cannot lose data we hold),
  `remote_wins`, `newest_wins` (offered but not recommended — clock skew between
  systems makes it less trustworthy than it looks), `manual`. Every decision is
  written to the lead's timeline; a conflict resolved silently is indistinguishable
  from one that never happened.
- **Adding an adapter touches no core file**: implement `CrmIntegration`, call
  `registerIntegration()`. That is the whole extension point.
- A failing adapter is reported as a status, never thrown — a broken integration
  must not make the engine look broken.

## Toolkit form integration ✅ VERIFIED LIVE (not simulated)

`xpertppc-ai/src/components/lead-form.tsx` now posts to the engine's
`POST /api/v1/capture` on `NEXT_PUBLIC_LEAD_ENGINE_URL` (default :4100), with its
own variable so the grader/keyword endpoints stay on the tools API.

**A consent checkbox was added**, unticked by default. This is what makes marketing
email possible at all — without it every marketing sequence is refused forever,
which was the correct-but-blocked state.

Verified by posting the form's exact payload to the running server:
```
box UNTICKED → consent {marketing: false, basis: 'none', capturedAt: null}
box TICKED   → consent {marketing: true,  basis: 'explicit_checkbox',
                        capturedAt: '2026-12-04T23:21:15.523Z', ip: '::1',
                        source: 'website-seo'}
source toolkit / google-ads · status new · service → customFields
CORS preflight from http://localhost:3300 → allowed
```


---

## Open issues / risks
- **No process supervision on Hostinger** (no pm2/systemd/Procfile anywhere in the
  repo). A standalone BullMQ worker has no deployment story yet; the Mongo queue
  adapter runs in-process and sidesteps this until it is solved.
- **Redis port 6379 occupied** by an unrelated project's container.
- Resend needs a verified domain and a new account; SMTP credentials already exist.


---

# Independent audits — three agents, none of whom built the engine

Run after Phase 7 against a suite of 519 passing tests. Between them they found
one critical defect, three high-severity vulnerabilities and several mediums that
**every one of those 519 tests had missed**.

Each auditor wrote its findings as tests asserting the *vulnerable* behaviour, so
every fix flipped its own tripwire red. That made the fixes self-verifying; all
were then rewritten to assert the secure behaviour.

## The one that mattered most

**C1 — the engine never ran.** `grep -rn "\.enqueue(" src` returned no call site
outside the queue module itself. Every test called `dispatchPendingEvents()` and
`processDueSteps()` by hand, which proved the handlers worked and proved nothing
about whether anything *called* them. In production the outbox would fill with
pending events, no automation would ever fire, no sequence step would ever send —
and the API would look perfectly healthy throughout.

Fixed with `runEngineTick()` in the worker, plus `tests/integration/engine-tick.test.ts`
which goes through HTTP and asserts the rule ran with no handler invoked directly.

## Security findings fixed

| | Finding | Fix |
|---|---|---|
| V1 | **API key scopes were never enforced.** A key issued for the public toolkit form could read every lead's PII, delete records, empty the suppression list and author marketing automation rules. | `requireScope` at every mount point |
| V2 | **Consent was forgeable in one request.** `PATCH /leads/:id` accepted a `consent` object, so any authenticated caller could manufacture an opt-in that never happened — and the gate would then correctly permit marketing mail. | `consent` removed from both lead schemas |
| V3 | **An unsubscribe was reversible in two requests** — writable `emailStatus` plus an unguarded suppression delete. | `emailStatus` removed; suppression delete is admin-only |
| V4 | No role separation outside `/api-keys`. | Scope gating now covers the write surface |
| V5 | **Rotating `X-Forwarded-For` defeated the capture limiter entirely** — 40 requests, zero 429s, against a 10-per-10-minute budget on an unauthenticated endpoint. `trust proxy: 1` trusts whatever sits in front, unconditionally. | `TRUST_PROXY`, empty by default |
| V6 | Same root cause poisoned the IP stored as **consent evidence**. | Socket address recorded alongside; evidence a visitor can dictate is not evidence |
| V7 | **PII in logs.** pino's `*.email` matches one level *down*, never a top-level key, so recipient addresses were printed in clear by the mailer and the suppression service. | Bare keys added to `redact`; those call sites log a domain, never an address |
| V8 | Body-parser errors became 500s, so an unauthenticated loop of `curl -d '{'` floods the error log and the 5xx alarm. | 4xx mapped properly: 400 / 413 / 415 |
| V10 | No maximum token lifetime, and no revocation — a 100-year `exp` was a permanent credential. | `exp` and `iat` required, lifetime capped at 24h |
| V11 | `JWT_SECRET` and `UNSUBSCRIBE_SECRET` could be identical; the separation was a convention, not a check. | Rejected at boot |
| V12 | `NO_CONSENT` was a shared mutable singleton handed out by reference. | Frozen |

Verified sound and left alone: JWT `alg` pinning, API key hashing and prefix-collision
handling, the capture endpoint's rejection of client-set internals, prototype-pollution
guards, unsubscribe token scoping and user-enumeration resistance, Gmail-alias
suppression folding, and the append-only audit trail.

## Reliability findings fixed

- **D1 — an outbox event stranded in `processing` was lost forever.** No lease, no
  sweep, unlike the job queue. A worker killed mid-dispatch silently orphaned that
  event's entire automation chain. Added `lockedUntil`/`lockedBy`, lease-aware
  claiming, and `recoverStuckEvents()` on the boot path.
- **D7 — mine, introduced the same session.** `runEngineTick` was fired with `void`,
  so SIGTERM mid-sweep abandoned a sequence step *after* its ledger row was claimed
  but before the provider was called. The next sweep then fails closed on that row:
  the step is never sent and leaves no `failed` row to find it by. Shutdown now
  awaits the in-flight tick.
- **D6** — a comment claimed `recoverStuck` was optional because "the claim query
  already ignores expired leases". It does not; the filter is `status:'pending'`.
  Corrected.

Proven genuinely sound by forcing the failure, not by reading code: outbox claim
atomicity (8 parallel claimers, 40 events, no overlap, every claimer non-empty),
automation idempotency (**mutation-tested** — dropping the unique index produced
2 emails), sequence exactly-once (same, index dropped → 2 provider calls),
crash-between-ledger-and-provider failing closed, unsubscribe racing a send,
poison-job handling, worker restart, and graceful drain.

## Still open, by choice

- `modules/integration` has no production consumer — it is the Phase 7 seam, and
  adding a live CRM adapter without credentials would be untested code pretending
  to be a feature.
- Architectural cleanups the reviewer raised (duplicated `isDuplicateKeyError`,
  three DI styles, `reporting` deep-importing module internals, the
  `modules → wiring` direction) are recorded but not done: they are refactors with
  no behavioural change, and doing them now would churn code the audits just
  validated.
- `leadRouter` — a module-level router built with empty side effects. Mounting it
  would silently disable activity and event recording. Left in place but flagged;
  `app.ts` uses `buildLeadRouter()` with real wiring.
