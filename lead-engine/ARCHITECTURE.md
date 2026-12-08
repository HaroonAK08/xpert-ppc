# XpertPPC Lead Engine — Architecture

A standalone lead management and automation engine. No dependency on the agency
API or any external CRM. The internal lead record is the source of truth.

## Shape

```
capture (http / webhook / import)
        │
        ▼
   Lead core ──────► activity log (append-only)
        │
        └──────────► event outbox ──► dispatcher ──► automation rules
                                                          │
                                        ┌─────────────────┤
                                        ▼                 ▼
                                   lead actions      sequences
                                                          │
                                                          ▼
                                                 scheduler (job queue)
                                                          │
                                                          ▼
                                                  ELIGIBILITY GATE
                                                          │
                                                          ▼
                                                   mail provider
```

## Two clocks

**Reactive.** A lead changes → a domain event is written in the same operation →
the dispatcher runs matching automation rules. The API responds before automations
run, so a slow rule never slows capture.

**Timed.** A worker polls for due sequence steps and jobs whose `runAt` has passed.

## Why an outbox

A domain event is persisted alongside the state change that caused it. If the
process dies between "lead created" and "automations ran", the event survives and
dispatches on the next tick. An in-process emitter would lose it.

## Durability rules

| Rule | Why |
|---|---|
| Claim before send | A `sequence_sends` row is inserted *before* the provider call. A crash after that leaves a `claimed` row, and the retry hits a unique-key conflict instead of sending twice. |
| Lease-based claims | A worker takes a time-boxed lease. A crashed worker's lease expires and the job returns to the pool. No orphaned work. |
| Atomic `findOneAndUpdate` | Two workers can never claim the same row. Proven by a parallel-claim test, not by reading code. |
| Dead, not deleted | A job that exhausts its retries becomes `dead` and stays for inspection. Nothing is silently dropped. |
| Depth limit | Every event carries a `depth`; actions that emit events increment it. At `MAX_EVENT_DEPTH` the chain stops. Without this, a rule that sets status on `status_changed` loops forever. |

## Consent model

The rule that shapes the whole email path: **submitting a form is a request for a
reply, not permission to market.**

- Every send declares a `purpose`: `transactional` or `marketing`.
- `consentAllows()` in `contracts/consent.ts` is the single decision point.
- Transactional always passes. Marketing requires `marketing === true`, a `basis`
  other than `none`, and a `capturedAt` timestamp.
- Consent is never inferred. The capture endpoint writes `NO_CONSENT` unless the
  payload carries an explicit opt-in, and records the IP, source and timestamp as
  evidence when it does.
- Eligibility is rechecked **at send time**, never at enrollment — a person can
  unsubscribe on day two of a seven-day sequence.

## Module ownership

| Module | Responsibility |
|---|---|
| `contracts/` | Shared vocabulary. Orchestrator-owned; modules import, never redeclare. |
| `modules/lead/` | Lead model, CRUD, pipeline and qualification axes |
| `modules/activity/` | Append-only audit log |
| `modules/event/` | Transactional outbox |
| `modules/queue/` | `JobQueue` + Mongo adapter |
| `modules/capture/` | Public ingestion |
| `modules/apikey/` | Hashed keys, scopes, revocation |
| `modules/automation/` | Trigger → conditions → actions |
| `modules/sequence/` | Sequences, enrollment, scheduled steps |
| `modules/suppression/` | Suppression list |
| `modules/mail/` | Eligibility gate, mailer, unsubscribe |
| `infra/mail/` | Provider adapters (noop, SMTP, future Resend) |
| `wiring/` | The seams. The only place that knows several modules at once. |

Services take repository interfaces and avoid importing express or mongoose, which
is what lets them be unit-tested without a database.

## Swappable infrastructure

Two interfaces exist so deployment reality can change without touching business
logic:

- **`JobQueue`** — Mongo adapter now (no extra service, runs in-process). BullMQ
  later, when a host that supervises a worker exists. Both pass the same tests.
- **`MailProvider`** — `noop` in development, SMTP in production using credentials
  that already exist. Resend is a documented future adapter, not a paid dependency.

## Where the background work runs

The host supervises the web process and nothing else — no pm2, systemd or
Procfile anywhere in the repo. So the engine runs **inside the API process** by
default (`RUN_WORKER_IN_PROCESS`), which is the same shape the existing agency
schedulers use and the only one the host can keep alive.

`src/engine-runtime.ts` holds the lifecycle: handler registration, the boot sweep
that frees leases a crash left behind, the tick that drains the outbox and due
sequence steps, and an ordered shutdown that lets an in-flight tick finish before
the queue stops. The standalone worker imports the same module, so the two modes
cannot drift — and drift here would be a silent correctness bug, not an obvious one.

Verified live: a lead captured over HTTP was qualified by its automation rule with
no worker process running, and SIGTERM drained cleanly with exit code 0.
