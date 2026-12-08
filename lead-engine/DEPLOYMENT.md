# XpertPPC Lead Engine — Deployment

## Honest status

| Component | State |
|---|---|
| API process | Implemented and tested. **Not deployed.** |
| Worker process | Runs **inside the API process** by default (`RUN_WORKER_IN_PROCESS=true`), because the host supervises the web process and nothing else. The standalone worker is built and tested for hosts that can supervise it. |
| MongoDB | Works locally and against Atlas. Not provisioned for this service. |
| SMTP sending | Adapter implemented. **Never exercised against a real mailbox.** `MAIL_DRIVER` defaults to `noop`. |
| BullMQ queue | Not implemented. The `JobQueue` interface exists so it can be added without touching business logic. |
| Resend | Not implemented. `getMailProvider()` refuses it with a clear error rather than silently falling back. |
| CRM sync | Boundary only. No live adapter. |

Nothing below claims a thing is running in production. It describes what each
piece needs in order to run.

## The two processes

```
src/server.ts   → the HTTP API      (default port 4100)
src/worker.ts   → the job processor (no port; polls MongoDB)
```

They are separate on purpose. The API must stay responsive while a sequence
sweep is sending email, and a worker crash must not take the capture endpoint
down with it.

**The worker is not optional.** Without it:
- outbox events are written but never dispatched → **no automation ever runs**
- sequence steps come due but are never claimed → **no email is ever sent**

The API will look perfectly healthy while neither happens. `GET /api/v1/reports/queue`
reports the oldest pending job's age — that number climbing is the symptom.

## The supervision problem — resolved by running in-process

The current Hostinger setup has **no process manager**. No pm2 config, no systemd
unit, no Procfile anywhere in the repository. The existing agency backend survives
only because its schedulers run *inside* the already-supervised web process.

**Decision: the engine runs inside the API process** (`RUN_WORKER_IN_PROCESS`,
default `true`). One process to keep alive, and the host already keeps it alive.

What this costs, stated plainly:
- A sequence sweep competes with request handling. At current volume that is
  nothing; at scale it is the reason to revisit.
- Scaling the API scales the engine with it. Several API instances means several
  engines — safe, because every claim is atomic and lease-based, but wasteful.
- A crash takes both down together. That is the same blast radius as today, since
  an unsupervised worker would stay dead anyway.

The standalone worker (`npm run start:worker`) is still built and tested. Switch to
it by setting `RUN_WORKER_IN_PROCESS=false` on the API and running the worker on a
host that supervises processes. Both modes share one implementation in
`src/engine-runtime.ts`, so neither can drift from the other.

**If you set `RUN_WORKER_IN_PROCESS=false` and do not run a worker**, the API still
accepts leads and still writes events — and nothing ever dispatches them. No
automation runs, no email sends. The process logs a warning at boot for exactly
this reason, and `GET /api/v1/reports/queue` shows the oldest pending job's age.

## Environment variables

Required — the process refuses to start without them, with every problem listed:

| Variable | Notes |
|---|---|
| `MONGODB_URI` | Required. No silent degradation: a lead engine that drops leads when the database is absent is worse than one that will not start. |
| `JWT_SECRET` | ≥32 chars. `openssl rand -hex 32`. |
| `UNSUBSCRIBE_SECRET` | ≥32 chars, and **must differ from `JWT_SECRET`** — the process refuses to start if they match. One leak must not compromise both. |

Optional, with defaults:

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | |
| `PORT` | `4100` | 4000 is the tools API, 5000 the agency API |
| `LOG_LEVEL` | `info` | |
| `CORS_ORIGINS` | `http://localhost:3300` | Comma-separated. Must include the toolkit origin or the form is blocked by the browser. |
| `API_PUBLIC_URL` | `http://localhost:4100` | **Baked into unsubscribe links.** Changing it later orphans links already sitting in inboxes. |
| `TRUST_PROXY` | *(empty)* | **Security-relevant.** Empty trusts nobody, so `X-Forwarded-For` is ignored and `req.ip` is the socket address. Behind Nginx set the proxy's IP or CIDR. Never a bare hop count: an audit proved `trust proxy: 1` let any caller rotate the header to defeat the capture rate limit entirely (40 requests, zero 429s) and choose the IP stored as their own consent evidence. |
| `QUEUE_DRIVER` | `mongo` | `bullmq` requires `REDIS_URL` |
| `REDIS_URL` | — | Not used today. Port 6379 on the dev machine is already taken by an unrelated container; use 6380. |
| `MAIL_DRIVER` | `noop` | `noop` logs instead of sending. Refuses to resolve anything but `noop` under `NODE_ENV=test`. |
| `MAIL_FROM` | `XpertPPC <team@xpertppc.com>` | |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` | — | All four required when `MAIL_DRIVER=smtp` |
| `RESEND_API_KEY` | — | Future adapter |
| `RUN_WORKER_IN_PROCESS` | `true` | Runs the engine inside the API. Set `false` ONLY when a standalone worker is actually running — otherwise events are written and never dispatched. |
| `WORKER_TICK_MS` | `15000` | How often the engine sweeps the outbox and due sequence steps. |
| `WORKER_BATCH_SIZE` | `25` | |

The toolkit frontend needs `NEXT_PUBLIC_LEAD_ENGINE_URL` pointing at this API.

## MongoDB

- Its **own database**, separate from the agency `xpertppc` database. Shared
  collections were how the old toolkit nearly wrote schema-incompatible documents
  into the CRM's `leads` collection.
- A standalone node is fine. **No code path uses transactions**, so a replica set
  is not required. Durability comes from atomic `findOneAndUpdate` claims and
  unique indexes, not from multi-document transactions.
- Indexes are created by `syncIndexes()`. Run it once at deploy:
  `ensureEventIndexes()`, `ensureAutomationRuleIndexes()`, `ensureIdentityIndexes()`,
  and `Lead.syncIndexes()`. **Index builds are asynchronous** — the unique indexes
  are what make idempotency and exactly-once work, so verify they exist before
  taking traffic.
- Backups must cover `leads`, `leadactivities`, `eventoutboxes`, `queuejobs`,
  `sequences`, `sequenceenrollments`, `sequencesends`, `suppressions`,
  `automationrules`, `automationruns`, `apikeys`, `externalidentities`.
  **`suppressions` is the one that matters legally** — losing it means emailing
  people who unsubscribed.

## SMTP

Credentials already exist for the agency backend (Gmail Workspace on :587,
Hostinger on :465). Reusing them is the zero-cost path.

Before switching `MAIL_DRIVER` from `noop`:
1. Send to a mailbox you control. Nothing in this engine has ever sent a real email.
2. Confirm the unsubscribe link resolves against the deployed `API_PUBLIC_URL`.
3. Confirm SPF/DKIM/DMARC on the sending domain (the toolkit has a tool for this).

Marketing mail carries `List-Unsubscribe`; transactional mail does not require it.

## Deploy and restart

```bash
npm ci
npm run build   # → dist/
npm start       # API + engine (RUN_WORKER_IN_PROCESS defaults to true)
```

On a host that supervises more than one process:

```bash
RUN_WORKER_IN_PROCESS=false npm start
npm run start:worker
```

Both handle SIGINT/SIGTERM: stop accepting work, drain in flight, close the
database, with a forced exit if draining stalls. A `SIGKILL` is survivable — a
worker that dies holding a job leaves a lease that expires, and the job returns
to the pool on the next sweep. That path is tested.

## Monitoring

- `GET /health` — liveness. Touches nothing.
- `GET /ready` — readiness. 503 until the database connects.
- `GET /api/v1/reports/queue` — **the real health signal.** A climbing oldest-pending
  age means the worker is not running.
- `GET /api/v1/reports/email` — sends, failures, and suppressions broken down by
  reason. This answers "why is email not going out".

Logs are JSON via pino, with email, phone, IP and auth headers redacted. Every
request carries an `x-request-id` that propagates to the activity rows it causes.
