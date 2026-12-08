# XpertPPC Lead Engine — API

Base: `/api/v1` unless stated. Every response is one of two shapes:

```json
{ "data": {}, "meta": {} }
{ "error": { "code": "validation_error", "message": "...", "details": [], "requestId": "..." } }
```

`requestId` appears on every error and in the `x-request-id` response header. It
propagates into the activity rows the request causes, so a failure can be traced
from a user report to the exact effects it had.

## Authentication

Two credentials, both handled by `authenticate` which **populates and never
rejects** — `requireAuth` on each route decides. Splitting them is what stops
"forgot to authenticate" from reading as "allowed".

- `Authorization: Bearer <jwt>` — a person. HS256 is pinned by the verifier, not
  read from the token header, so `alg:none` forgery fails.
- `x-api-key: lek_...` — a server. Stored as a SHA-256 hash with `select:false`;
  the raw key is shown once at issue and is unrecoverable afterwards.

## Public

| Route | Notes |
|---|---|
| `POST /api/v1/capture` | The only public write. Rate limited to 10 per 10 min per IP. |
| `GET /unsubscribe/:leadId?token=` | **Root, not `/api/v1`.** The URL is baked into sent emails and cannot be moved later. |
| `GET /health` | Liveness. Touches no dependency. |
| `GET /ready` | Readiness. 503 until MongoDB connects. |

### `POST /api/v1/capture`

```json
{ "name": "Ada", "email": "ada@example.com", "company": "", "phone": "",
  "message": "", "service": "SEO", "sourceTool": "google-ads",
  "sourcePath": "/grader", "utm": {}, "consentMarketing": false,
  "externalId": "" }
```

`z.strictObject`, so unknown keys are a 400. **`status`, `qualification`,
`ownerId`, `tags`, `emailStatus`, `source` and `consent` are not accepted** — a
public caller must never set its own pipeline position or owner. `source` is
always `toolkit`, set server-side.

- `service` → `customFields.service`; `sourceTool` → `sourceDetail`
- `consentMarketing: true` records `basis: explicit_checkbox` with a timestamp,
  the IP, and the form it came from. Anything else records `NO_CONSENT`.
  **Consent is never inferred from submission.**
- `Idempotency-Key` header: the same key within 24h returns the original lead
  with `200` and `meta.idempotent`, rather than creating a second one. A fresh
  creation is `201`.

## Private — all require authentication

Returns `401 unauthorized` without credentials. `tests/integration/route-surface.test.ts`
asserts this for every route below, because `/api/v1/leads` once shipped open.

**Leads** — `GET|POST /leads` · `GET|PATCH|DELETE /leads/:id` ·
`POST /leads/:id/status` · `POST /leads/:id/qualification` · `POST /leads/:id/owner`

`PATCH` cannot change status, qualification or owner: those have dedicated
endpoints, and the update type omits them so the compiler enforces it. The two
axes are independent — changing one never moves the other.

**Activity** — `GET /leads/:leadId/activity`. Append-only; the model refuses
`updateOne`/`deleteMany`.

**Automations** — `GET|POST /automations` · `GET|PATCH|DELETE /automations/:id` ·
`POST /automations/:id/enable|disable` · `POST /automations/:id/dry-run` ·
`GET /automations/:id/runs`

`dry-run` reports what *would* happen and executes nothing. Authoring rules
without it is unsafe.

**Sequences** — `GET|POST /sequences` · `GET|PATCH|DELETE /sequences/:id` ·
`POST /sequences/:id/enroll` · `GET /sequences/:id/stats|enrollments` ·
`POST /enrollments/:id/pause|resume` · `DELETE /enrollments/:id`

A sequence declares `purpose` once (`transactional` | `marketing`) and it is
**immutable on update**. Flipping a live sequence either way would launder
marketing past the consent gate or retroactively demand consent from everyone
already enrolled.

**Suppressions** — `GET|POST /suppressions` · `DELETE /suppressions/:email`

**API keys** — `GET|POST /api-keys` · `DELETE /api-keys/:id` (admin only; an API
key cannot mint another key)

**Reports** — `/reports/overview` · `/reports/leads/sources` ·
`/reports/leads/trend` · `/reports/conversion` · `/reports/automations` ·
`/reports/email` · `/reports/sequences` · `/reports/queue` · `/reports/activity`

Only metrics backed by stored data. A conversion rate over zero leads is `null`,
not `0`. Open and click rates are **not reported at all** — nothing tracks them,
and 0% would be indistinguishable from "never measured".

## Errors

`validation_error` 400 (with per-field `details`) · `unauthorized` 401 ·
`forbidden` 403 · `not_found` 404 · `conflict` 409 · `rate_limited` 429 ·
`external_service_error` 502 · `internal_error` 500
