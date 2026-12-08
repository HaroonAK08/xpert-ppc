# XpertPPC Lead Engine

A standalone lead management and automation engine. No dependency on the agency
API or any external CRM — the internal lead record is the source of truth.

## What it does

A stranger submits a form; the engine captures the lead, records every change in
an append-only timeline, runs matching automation rules, enrols eligible leads in
email sequences, and refuses to send anything the recipient has not agreed to.

## Documentation

| Document | Covers |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the parts fit, the two clocks, durability rules, the consent model |
| [API.md](API.md) | Every route, the response envelope, what the public surface will and will not accept |
| [SCHEMA.md](SCHEMA.md) | All 12 collections, and the four unique indexes that carry correctness guarantees |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Processes, environment variables, the supervision problem, monitoring |
| [PROGRESS.md](PROGRESS.md) | Build history, decisions, audit findings and what remains open |

## Running it

```bash
npm ci
cp .env.example .env   # fill in MONGODB_URI, JWT_SECRET, UNSUBSCRIBE_SECRET
npm run dev            # API on :4100, with the engine running inside it
```

`JWT_SECRET` and `UNSUBSCRIBE_SECRET` must each be at least 32 characters and must
differ from each other; the process refuses to start otherwise.

**The background engine runs inside the API process** (`RUN_WORKER_IN_PROCESS`,
default true), because the host supervises the web process and nothing else. A
standalone worker exists for hosts that can supervise one — both modes share a
single implementation in `src/engine-runtime.ts`.

Turn it off only when a worker is genuinely running elsewhere. Without either,
events are written and never dispatched: no automation runs, no email sends, and
the API looks perfectly healthy throughout. `GET /api/v1/reports/queue` shows the
oldest pending job's age; that number climbing is the symptom.

```bash
npm test                 # 768 tests
npm run typecheck
npm run build
```

## Two rules that shaped the design

**Submitting a form is a request for a reply, not permission to market.** Every
send declares a `purpose`. Transactional mail always goes; marketing requires a
recorded consent basis, a timestamp and evidence. Consent is never inferred, and
eligibility is rechecked at *send* time — someone can unsubscribe on day two of a
seven-day sequence.

**Report only what is stored.** A conversion rate over zero leads is `null`, not
`0`. Open and click rates are not reported at all, because nothing tracks them and
0% would be indistinguishable from "never measured".

## Status

Implemented and tested: capture, lead management, activity log, outbox, job queue,
automation engine, sequences, suppression, unsubscribe, reporting, API keys.

Implemented but **not deployed**: everything. The supervision question is settled
— the engine runs in-process — but nothing is running in production yet.

Not implemented, deliberately: BullMQ (the `JobQueue` interface exists for it),
Resend (same for `MailProvider`), and any live CRM adapter — Phase 7 ships the
boundary, not a connector to a system we hold no credentials for.
