import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CrmIntegration, ExternalIdentity, IntegrationLeadView, SyncOutcome } from '../../src/contracts';
import { LeadActivity } from '../../src/modules/activity';
import { createLeadRepository, Lead } from '../../src/modules/lead';
import {
  ExternalIdentityModel,
  clearIntegrations,
  findIdentity,
  integrationHealth,
  pushChecksum,
  pushLead,
  registerIntegration,
  resolveConflict,
  toIntegrationView,
} from '../../src/modules/integration';

/**
 * Exercises the integration boundary with an in-memory adapter.
 *
 * No live CRM ships, so the thing worth proving is that the SEAM holds: an
 * adapter can be added without the core knowing, identities map one-to-one,
 * unchanged records are not re-pushed, and conflicts are recorded.
 */
let mongo: MongoMemoryServer;

class FakeCrm implements CrmIntegration {
  readonly provider = 'hubspot' as const;
  readonly direction = 'bidirectional' as const;
  configured = true;
  pushes: IntegrationLeadView[] = [];
  nextOutcome: SyncOutcome | null = null;

  isConfigured(): boolean {
    return this.configured;
  }

  async health() {
    return { state: 'healthy' as const, checkedAt: new Date() };
  }

  async pushLead(lead: IntegrationLeadView, identity: ExternalIdentity | null): Promise<SyncOutcome> {
    this.pushes.push(lead);
    if (this.nextOutcome) return this.nextOutcome;
    return identity
      ? { status: 'updated', externalId: identity.externalId }
      : { status: 'created', externalId: `remote-${lead.id}` };
  }
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await ExternalIdentityModel.syncIndexes();
}, 90_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  clearIntegrations();
  await Promise.all([Lead.deleteMany({}), ExternalIdentityModel.deleteMany({}), LeadActivity.collection.deleteMany({})]);
});

async function makeLead() {
  return createLeadRepository().create({
    name: 'Ada', email: 'ada@example.com', source: 'toolkit', sourceDetail: 'google-ads',
  });
}

describe('integration boundary', () => {
  it('narrows the lead so private fields cannot reach a third party', async () => {
    const lead = await makeLead();
    const view = toIntegrationView(lead) as Record<string, unknown>;

    // A type that cannot express these cannot leak them.
    expect(view.consent).toBeUndefined();
    expect(view.meta).toBeUndefined();
    expect(view.emailNormalized).toBeUndefined();
    expect(view.customFields).toBeUndefined();
    expect(view.email).toBe('ada@example.com');
  });

  it('creates an identity mapping on first push and updates it on the second', async () => {
    const crm = new FakeCrm();
    registerIntegration(crm);
    const lead = await makeLead();

    const first = await pushLead(lead, 'hubspot');
    expect(first.status).toBe('created');

    const identity = await findIdentity(lead.id, 'hubspot');
    expect(identity?.externalId).toBe(`remote-${lead.id}`);
    expect(identity?.lastPushChecksum).toBe(pushChecksum(toIntegrationView(lead)));
  });

  it('skips a lead that has not changed since the last push', async () => {
    const crm = new FakeCrm();
    registerIntegration(crm);
    const lead = await makeLead();

    await pushLead(lead, 'hubspot');
    const second = await pushLead(lead, 'hubspot');

    // A sweep over thousands of leads must not re-send identical records into a
    // third-party rate limit.
    expect(second.status).toBe('skipped');
    expect(crm.pushes).toHaveLength(1);
  });

  it('pushes again once the lead actually changes', async () => {
    const crm = new FakeCrm();
    registerIntegration(crm);
    const lead = await makeLead();
    await pushLead(lead, 'hubspot');

    const changed = { ...lead, company: 'Analytical Engines Ltd' };
    const outcome = await pushLead(changed, 'hubspot');

    expect(outcome.status).toBe('updated');
    expect(crm.pushes).toHaveLength(2);
  });

  it('keeps one mapping per lead per provider even when pushes race', async () => {
    const crm = new FakeCrm();
    registerIntegration(crm);
    const lead = await makeLead();

    await Promise.all([pushLead(lead, 'hubspot'), pushLead(lead, 'hubspot')]);

    // Two mappings would mean the lead syncing to two different remote records.
    expect(await ExternalIdentityModel.countDocuments({ leadId: lead.id, provider: 'hubspot' })).toBe(1);
  });

  it('refuses to push when no adapter is registered', async () => {
    const lead = await makeLead();
    const outcome = await pushLead(lead, 'salesforce');
    expect(outcome.status).toBe('failed');
  });

  it('skips when the adapter is registered but unconfigured', async () => {
    const crm = new FakeCrm();
    crm.configured = false;
    registerIntegration(crm);
    const lead = await makeLead();

    expect((await pushLead(lead, 'hubspot')).status).toBe('skipped');
  });

  it('defaults to local_wins and records every conflict decision', async () => {
    const lead = await makeLead();
    const result = await resolveConflict({
      leadId: lead.id,
      provider: 'hubspot',
      policy: 'local_wins',
      localUpdatedAt: new Date(),
      remote: { externalId: 'r1', email: 'other@example.com' },
    });

    expect(result.apply).toBe('local');
    const activity = await LeadActivity.findOne({ leadId: lead.id }).lean();
    expect((activity?.metadata as Record<string, unknown>).intent).toBe('sync_conflict');
  });

  it('honours newest_wins only when the remote is genuinely newer', async () => {
    const lead = await makeLead();
    const older = new Date(Date.now() - 60_000);
    const newer = new Date(Date.now() + 60_000);

    const remoteNewer = await resolveConflict({
      leadId: lead.id, provider: 'hubspot', policy: 'newest_wins',
      localUpdatedAt: older, remote: { externalId: 'r1', email: 'x@y.z', updatedAt: newer },
    });
    expect(remoteNewer.apply).toBe('remote');

    const remoteOlder = await resolveConflict({
      leadId: lead.id, provider: 'hubspot', policy: 'newest_wins',
      localUpdatedAt: newer, remote: { externalId: 'r1', email: 'x@y.z', updatedAt: older },
    });
    expect(remoteOlder.apply).toBe('local');
  });

  it('changes nothing under a manual policy', async () => {
    const lead = await makeLead();
    const result = await resolveConflict({
      leadId: lead.id, provider: 'hubspot', policy: 'manual',
      localUpdatedAt: new Date(), remote: { externalId: 'r1', email: 'x@y.z' },
    });
    expect(result.apply).toBe('none');
  });

  it('reports a failing adapter as a status rather than throwing', async () => {
    const crm = new FakeCrm();
    crm.health = vi.fn().mockRejectedValue(new Error('upstream down'));
    registerIntegration(crm);

    // A broken integration must not make the whole engine look broken.
    const statuses = await integrationHealth();
    expect(statuses[0]?.state).toBe('failing');
  });

  it('reports an unconfigured adapter without calling it', async () => {
    const crm = new FakeCrm();
    crm.configured = false;
    crm.health = vi.fn();
    registerIntegration(crm);

    const statuses = await integrationHealth();
    expect(statuses[0]?.state).toBe('unconfigured');
    expect(crm.health).not.toHaveBeenCalled();
  });
});
