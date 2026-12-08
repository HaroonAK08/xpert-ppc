/**
 * Turning one analysed dataset into observations.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THIS IS THE SEAM, AND IT IS NOT CONNECTED
 * ──────────────────────────────────────────────────────────────────────────
 * This is where a snapshot would become a row in a history. Nothing calls it.
 * `routes/analyze.ts` builds a report and returns it; no store exists, so
 * there is nowhere for the output of this function to go. That is recorded
 * here, in HISTORICAL_AND_ML.md and in KNOWN_LIMITATIONS, rather than being
 * disguised by wiring it into the request path to produce a value that is
 * then dropped.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY A LABEL IS NOT A PERIOD
 * ──────────────────────────────────────────────────────────────────────────
 * `reportingPeriod` can be a user-typed string — "last 30 days", "Q3". Those
 * cannot be stored as history: "last 30 days" means a different 30 days every
 * time it is written, so two observations carrying it would overlap by an
 * unknown amount and the alignment check could never see it. The ingest
 * refuses rather than resolving the label against today's date, which would
 * invent a range the file never stated.
 */

import type { AdDataset } from '../contracts/canonical';
import {
  resolveAccountIdentity,
  resolveCampaignIdentity,
  type AccountIdentity,
  type AccountIdentityStrategy,
  type CampaignIdentity,
  type CampaignIdentityStrategy,
} from './identity';
import { makeObservation, type EntityRef, type Observation, type ObservationSource } from './observation';
import { makePeriod, type DatePeriod } from './period';

export type IngestOptions = {
  /** The operator's key for this account. Without one, a CSV has no stable identity. */
  declaredAccountKey?: string | null;
  /** Keyed by campaign name as it appears in the dataset. */
  declaredCampaignKeys?: Readonly<Record<string, string>>;
  accountStrategies?: readonly AccountIdentityStrategy[];
  campaignStrategies?: readonly CampaignIdentityStrategy[];
  /** Defaults to now. Explicit when replaying a stored dataset. */
  recordedAt?: string;
};

/** A campaign that could not be turned into an observation, and why. Never silently dropped. */
export type SkippedCampaign = {
  name: string;
  code: 'no_period' | 'unresolvable_identity' | 'invalid_period';
  reason: string;
};

export type DatasetIngestResult =
  | {
      ok: true;
      account: Observation;
      accountIdentity: AccountIdentity;
      campaigns: Observation[];
      campaignIdentities: CampaignIdentity[];
      skipped: SkippedCampaign[];
    }
  | { ok: false; code: 'no_period' | 'unresolvable_identity' | 'invalid_period'; message: string };

function sourceOf(dataset: AdDataset): ObservationSource {
  return {
    kind: dataset.provenance.kind,
    adapter: dataset.provenance.adapter,
    fingerprint: dataset.provenance.fingerprint,
  };
}

function periodOf(start: string | null, end: string | null): { ok: true; period: DatePeriod } | { ok: false; message: string } {
  if (start === null || end === null) {
    return { ok: false, message: 'The source did not state a start and end date.' };
  }
  const period = makePeriod(start, end);
  return period.ok ? { ok: true, period: period.period } : { ok: false, message: period.message };
}

/**
 * One dataset in, one account observation and N campaign observations out.
 *
 * Refuses at the account level when there is no dated period or no resolvable
 * identity, because a campaign observation whose account scope is unknown
 * cannot be keyed at all.
 */
export function observationsFromDataset(dataset: AdDataset, options: IngestOptions = {}): DatasetIngestResult {
  const accountPeriod = periodOf(dataset.account.reportingPeriod.start, dataset.account.reportingPeriod.end);
  if (!accountPeriod.ok) {
    return {
      ok: false,
      code: 'no_period',
      message:
        `${accountPeriod.message} A reporting period label such as ` +
        `"${dataset.account.reportingPeriod.label ?? 'unstated'}" is not a date range and cannot be stored as history.`,
    };
  }

  const identity = resolveAccountIdentity(
    { account: dataset.account, declaredKey: options.declaredAccountKey ?? null },
    options.accountStrategies,
  );
  if (!identity.ok) {
    return { ok: false, code: 'unresolvable_identity', message: identity.message };
  }
  const accountIdentity = identity.identity;

  const source = sourceOf(dataset);
  const accountRef: EntityRef = {
    level: 'account',
    key: accountIdentity.key,
    accountKey: accountIdentity.key,
    label: dataset.account.name ?? accountIdentity.key,
    identityStrategy: accountIdentity.strategy,
  };

  const accountObservation = makeObservation({
    entity: accountRef,
    period: accountPeriod.period,
    source,
    observed: dataset.account.observed,
    ...(options.recordedAt ? { recordedAt: options.recordedAt } : {}),
  });
  if (!accountObservation.ok) {
    return { ok: false, code: 'invalid_period', message: accountObservation.message };
  }

  const campaigns: Observation[] = [];
  const campaignIdentities: CampaignIdentity[] = [];
  const skipped: SkippedCampaign[] = [];

  for (const campaign of dataset.campaigns) {
    // A campaign with no dated range of its own falls back to the account's.
    // The adapter already copies the file's range onto every campaign, so this
    // is the same range, not a borrowed one.
    const range = campaign.dateRange ?? { start: accountPeriod.period.start, end: accountPeriod.period.end };
    const period = periodOf(range.start, range.end);
    if (!period.ok) {
      skipped.push({ name: campaign.name, code: 'no_period', reason: period.message });
      continue;
    }

    const resolved = resolveCampaignIdentity(
      {
        campaign,
        account: accountIdentity,
        declaredKey: options.declaredCampaignKeys?.[campaign.name] ?? null,
      },
      options.campaignStrategies,
    );
    if (!resolved.ok) {
      skipped.push({ name: campaign.name, code: 'unresolvable_identity', reason: resolved.message });
      continue;
    }

    const observation = makeObservation({
      entity: {
        level: 'campaign',
        key: resolved.identity.key,
        accountKey: accountIdentity.key,
        label: campaign.name,
        identityStrategy: resolved.identity.strategy,
      },
      period: period.period,
      source,
      observed: campaign.observed,
      ...(options.recordedAt ? { recordedAt: options.recordedAt } : {}),
    });
    if (!observation.ok) {
      skipped.push({ name: campaign.name, code: 'invalid_period', reason: observation.message });
      continue;
    }

    campaigns.push(observation.observation);
    campaignIdentities.push(resolved.identity);
  }

  return {
    ok: true,
    account: accountObservation.observation,
    accountIdentity,
    campaigns,
    campaignIdentities,
    skipped,
  };
}
