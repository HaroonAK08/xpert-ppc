import { createHash } from 'node:crypto';
import type {
  ConflictPolicy,
  ExternalIdentity,
  IntegrationLeadView,
  IntegrationProvider,
  RemoteLead,
  SyncOutcome,
} from '../../contracts';
import { record } from '../activity';
import type { LeadRecord } from '../lead';
import { logger } from '../../infra/logger';
import { ExternalIdentityModel } from './identity.model';
import { getIntegration } from './registry';

/**
 * Narrows a lead to what an integration may see.
 *
 * `meta.ip`, consent evidence and the activity trail are deliberately absent: a
 * view that cannot express them cannot leak them to a third party.
 */
export function toIntegrationView(lead: LeadRecord): IntegrationLeadView {
  return {
    id: lead.id,
    email: lead.email,
    name: lead.name,
    phone: lead.phone,
    company: lead.company,
    status: lead.status,
    qualification: lead.qualification,
    source: lead.source,
    sourceDetail: lead.sourceDetail,
    tags: [...lead.tags],
    createdAt: lead.createdAt,
    updatedAt: lead.updatedAt,
  };
}

/** Stable hash of what we would push, so an unchanged lead is skipped. */
export function pushChecksum(view: IntegrationLeadView): string {
  return createHash('sha256').update(JSON.stringify(view)).digest('hex');
}

export async function findIdentity(
  leadId: string,
  provider: IntegrationProvider,
  accountRef = '',
): Promise<ExternalIdentity | null> {
  const row = await ExternalIdentityModel.findOne({ leadId, provider, accountRef }).lean();
  if (!row) return null;
  return {
    leadId: String(row.leadId),
    provider: row.provider as IntegrationProvider,
    externalId: row.externalId,
    accountRef: row.accountRef,
    lastPushedAt: row.lastPushedAt ?? null,
    lastPulledAt: row.lastPulledAt ?? null,
    lastPushChecksum: row.lastPushChecksum ?? null,
  };
}

/**
 * Push one lead to one remote system.
 *
 * Skips when the checksum is unchanged — a sweep over thousands of leads must
 * not hammer a third-party rate limit re-sending identical records.
 */
export async function pushLead(
  lead: LeadRecord,
  provider: IntegrationProvider,
  accountRef = '',
): Promise<SyncOutcome> {
  const adapter = getIntegration(provider);
  if (!adapter) return { status: 'failed', error: `No adapter registered for ${provider}.`, retryable: false };
  if (!adapter.pushLead) return { status: 'skipped', reason: 'adapter is pull-only' };
  if (!adapter.isConfigured()) return { status: 'skipped', reason: 'integration not configured' };

  const view = toIntegrationView(lead);
  const checksum = pushChecksum(view);
  const identity = await findIdentity(lead.id, provider, accountRef);

  if (identity && identity.lastPushChecksum === checksum) {
    return { status: 'skipped', reason: 'unchanged since last push' };
  }

  const outcome = await adapter.pushLead(view, identity);

  if (outcome.status === 'created' || outcome.status === 'updated') {
    // Upsert on the unique (leadId, provider, accountRef): a retry that raced
    // must not create a second mapping pointing at a second remote record.
    await ExternalIdentityModel.findOneAndUpdate(
      { leadId: lead.id, provider, accountRef },
      { $set: { externalId: outcome.externalId, lastPushedAt: new Date(), lastPushChecksum: checksum } },
      { upsert: true },
    );
  }

  return outcome;
}

/**
 * Settle a disagreement between our record and a remote one.
 *
 * `local_wins` is the default because it cannot lose data we hold. Every
 * decision is written to the lead's timeline — a conflict resolved silently is
 * indistinguishable from one that never happened.
 */
export async function resolveConflict(input: {
  leadId: string;
  provider: IntegrationProvider;
  policy: ConflictPolicy;
  localUpdatedAt: Date;
  remote: RemoteLead;
}): Promise<{ apply: 'local' | 'remote' | 'none' }> {
  const { policy, localUpdatedAt, remote } = input;

  let apply: 'local' | 'remote' | 'none';
  switch (policy) {
    case 'remote_wins':
      apply = 'remote';
      break;
    case 'newest_wins':
      // Clock skew between two systems makes this less trustworthy than it
      // looks; it is offered, not recommended.
      apply = remote.updatedAt && remote.updatedAt > localUpdatedAt ? 'remote' : 'local';
      break;
    case 'manual':
      apply = 'none';
      break;
    case 'local_wins':
    default:
      apply = 'local';
      break;
  }

  await record({
    leadId: input.leadId,
    action: 'lead_updated',
    actorType: 'system',
    actorName: 'Integration',
    metadata: {
      intent: 'sync_conflict',
      provider: input.provider,
      policy,
      applied: apply,
      remoteExternalId: remote.externalId,
    },
    correlationId: null,
  });

  logger.info({ leadId: input.leadId, provider: input.provider, policy, apply }, 'sync conflict resolved');
  return { apply };
}
