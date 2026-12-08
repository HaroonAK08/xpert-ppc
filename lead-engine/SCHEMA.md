# XpertPPC Lead Engine — Database Schema

12 collections in their own MongoDB database. Index definitions below are taken
from the model files, not from memory.

## The four unique indexes that carry guarantees

These are not optimisations. Each one is the mechanism behind a correctness
property, and losing one silently breaks it.

| Index | Collection | Guarantees |
|---|---|---|
| `{source, externalId}` unique, partial `externalId > ''` | `leads` | One lead per provider record. Partial so the many leads with no external id do not collide. |
| `{enrollmentId, stepIndex}` unique | `sequencesends` | **Exactly-once email.** The row is inserted *before* the provider call; a duplicate key means "already sent". |
| `{sequenceId, leadId}` unique | `sequenceenrollments` | Double enrollment is impossible. |
| `{ruleId, eventId}` unique | `automationruns` | A redelivered event cannot re-run the same rule. |

Two more protect the integration boundary: `{leadId, provider, accountRef}` and
`{provider, accountRef, externalId}`, both unique on `externalidentities`.

**A sparse unique index skips ABSENT fields, not `null` ones.** Writing
`dedupeKey: null` makes every keyless document collide on the first insert. Both
`eventoutboxes` and `queuejobs` use `default: undefined` for this reason — the bug
was found twice during development and would have presented as "events silently
stop firing after the first one".

## leads

Identity: `email` (stored as typed), `emailNormalized` (Google dots and `+suffix`
folded, the dedupe key), `phone`, `phoneNormalized`.

**Two independent axes.** `status` is pipeline position: `new → contacted →
replied → interested → follow_up → converted | not_interested | closed`.
`qualification` is whether the lead is real: `unreviewed | real | false_lead |
spam`. Neither derives from the other — a lead can be `converted` and later found
to be spam without rewriting its pipeline history.

`consent` subdocument: `{ marketing, basis, capturedAt, ip, source }`. `basis` is
constrained by enum, not a free string — `consentAllows` rejects only the literal
`'none'`, so an unconstrained field meant `basis: ''` with `marketing: true` would
have passed the consent check.

Attribution: `source`, `sourceDetail`, `sourcePath`, `utm{}`, `meta{ip,userAgent,referer}`.
Delivery: `emailStatus` (`active | unsubscribed | bounced | complained`).

Indexes: `{emailNormalized, createdAt}`, `{phoneNormalized}`, `{status, createdAt}`,
`{qualification}`, `{ownerId, status}`, text on name/email/company/message, plus
the partial unique above.

## leadactivities — append-only

`leadId`, `actorType` (`user|system|automation|sequence|api`), `actorId`,
`actorName` (denormalised so a deleted user still shows a name), `action`,
`metadata`, `correlationId`. `createdAt` only — no `updatedAt`.

Pre-hooks refuse `updateOne`, `updateMany`, `deleteOne`, `deleteMany`,
`findOneAndUpdate` and `replaceOne`. The one sanctioned delete drops to the native
driver inside `purgeActivityForLead`, so the bypass cannot be reached by an
ordinary caller. An audit log that can be quietly rewritten is not an audit log.

Indexes: `{leadId, createdAt}`, `{action, createdAt}`, `{createdAt}`.

## eventoutboxes — the transactional outbox

`name`, `payload`, `depth`, `correlationId`, `status` (`pending|processing|done|failed`),
`attempts`, `nextAttemptAt`, `lastError`, `dedupeKey`.

Written in the same operation as the state change that caused it. If the process
dies between "lead created" and "automations ran", the event survives and
dispatches on the next tick. `depth` is the loop guard: an automation-caused
change carries its cause's depth + 1, and `MAX_EVENT_DEPTH` stops the chain.

Indexes: `{status, nextAttemptAt}` (the claim query), `{name, createdAt}`,
`{dedupeKey}` unique sparse.

## queuejobs

`name`, `payload`, `status` (`pending|processing|completed|dead`), `attempts`,
`maxAttempts`, `runAt`, `lockedUntil`, `lockedBy`, `lastError`, `dedupeKey`.

Lease-based: a claim sets `lockedUntil`, and a crashed worker's lease expires so
the job returns to the pool. `attempts` increments **at claim, not at failure** —
a worker killed mid-handler has still consumed an attempt, which wastes a retry
on an innocent crash but stops a job that kills its worker from cycling forever.
No `failed` status: a job retries or reaches `dead`, and dead jobs are kept for
inspection, never deleted.

Indexes: `{status, runAt, lockedUntil}`, `{name, status}`, `{dedupeKey}` unique sparse.

## sequences / sequenceenrollments / sequencesends

`sequences`: `name`, `steps[{delayHours, subject, body}]`, `enabled`, **`purpose`**
(`transactional|marketing`, immutable after creation).

`sequenceenrollments`: `sequenceId`, `leadId`, `currentStep`, `status`
(`active|paused|completed|stopped`), `nextSendAt`, `lockedUntil`, `lockedBy`,
`stoppedReason`, `attempts`.

`sequencesends`: the exactly-once ledger. `enrollmentId`, `stepIndex`, `status`
(`claimed|sent|failed|skipped`), `providerMessageId`, `denyReason`, `error`.
A `skipped` row with a `denyReason` is how "why did this person not get the email"
stays answerable.

## suppressions

`emailNormalized` (unique), `reason` (`unsubscribe|bounce|complaint|manual`),
`source`, `notes`. Keyed on the normalised address so `a.d.a+promo@googlemail.com`
and `ada@gmail.com` are one entry — one inbox, one complaint.

**This is the collection that matters legally.** Losing it means emailing people
who unsubscribed.

## automationrules / automationruns

`automationrules`: `trigger`, `conditions[{field, op, value}]`, `actions[]`
(discriminated union, validated by zod on write — Mongoose can only express it as
Mixed), `enabled`, `order`, `runOncePerLead`.

`automationruns`: execution history. `ruleId`, `eventId`, `leadId`, `outcome`
(`matched|skipped|failed`), `actionsRun[{type, ok, error}]`, `durationMs`. The row
is inserted *before* any action runs, so the unique index claims the pair.

## apikeys / externalidentities

`apikeys`: `label`, `hash` (SHA-256, `select:false`), `prefix` (indexed, for
lookup and display), `scopes`, `lastUsedAt`, `revokedAt`. The raw key is returned
once at issue and is unrecoverable.

`externalidentities`: `leadId`, `provider`, `externalId`, `accountRef`,
`lastPushedAt`, `lastPulledAt`, `lastPushChecksum`. A separate collection, not a
field on Lead, because a lead can live in several remotes and removing an
integration must not rewrite lead data.

## Transactions

**No code path uses `startSession` or `withTransaction`.** A standalone MongoDB is
sufficient; a replica set is not required. Correctness comes from atomic
`findOneAndUpdate` claims and the unique indexes above.
