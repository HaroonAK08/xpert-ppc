/**
 * ORCHESTRATOR-OWNED. Phase 7: the boundary a future external CRM plugs into.
 *
 * Nothing here talks to a live third party. These are the shapes an adapter must
 * satisfy, written now so that adding Salesforce or HubSpot later is a new file
 * in `infra/integrations/` rather than a change to the lead engine.
 *
 * THE GOVERNING RULE: the internal XpertPPC lead is the source of truth. A remote
 * system is a replica we push to and optionally read from. When the two disagree
 * and no explicit policy says otherwise, ours wins and the disagreement is
 * recorded rather than silently resolved.
 */

export const INTEGRATION_PROVIDERS = ['hubspot', 'salesforce', 'pipedrive', 'zoho', 'webhook', 'sheets'] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export const SYNC_DIRECTIONS = ['push', 'pull', 'bidirectional'] as const;
export type SyncDirection = (typeof SYNC_DIRECTIONS)[number];

export const INTEGRATION_HEALTH = ['healthy', 'degraded', 'failing', 'disconnected', 'unconfigured'] as const;
export type IntegrationHealth = (typeof INTEGRATION_HEALTH)[number];

/**
 * How a disagreement between our record and the remote one is settled.
 *
 * `local_wins` is the default and the safe choice: it cannot lose data we hold.
 * `remote_wins` is offered for migrations where the remote genuinely is
 * authoritative. `newest_wins` needs both sides to carry trustworthy timestamps —
 * clock skew between systems makes it a worse default than it looks.
 * `manual` records the conflict and changes nothing.
 */
export const CONFLICT_POLICIES = ['local_wins', 'remote_wins', 'newest_wins', 'manual'] as const;
export type ConflictPolicy = (typeof CONFLICT_POLICIES)[number];

/**
 * Maps one internal lead to its counterpart in one remote system.
 *
 * Separate from the Lead itself on purpose: a lead can exist in several remotes
 * at once, and deleting an integration must not touch lead data.
 */
export type ExternalIdentity = {
  leadId: string;
  provider: IntegrationProvider;
  /** The remote system's own id. Opaque to us. */
  externalId: string;
  /** Which account/tenant of the provider, when one install serves several. */
  accountRef: string;
  lastPushedAt: Date | null;
  lastPulledAt: Date | null;
  /** Hash of the payload we last pushed, so an unchanged record is not re-sent. */
  lastPushChecksum: string | null;
};

export type SyncOutcome =
  | { status: 'created'; externalId: string }
  | { status: 'updated'; externalId: string }
  | { status: 'skipped'; reason: string }
  | { status: 'conflict'; detail: string; resolution: ConflictPolicy }
  /** `retryable` decides whether the queue backs off or gives up. */
  | { status: 'failed'; error: string; retryable: boolean };

export type RemoteLead = {
  externalId: string;
  email: string;
  name?: string;
  phone?: string;
  company?: string;
  status?: string;
  updatedAt?: Date;
  /** Anything the provider returns that we do not model. Never interpreted. */
  raw?: Record<string, unknown>;
};

/**
 * What an adapter must implement. Deliberately small: every method is optional
 * except `name`, `isConfigured` and `health`, so a push-only integration does not
 * have to pretend it can pull.
 */
export interface CrmIntegration {
  readonly provider: IntegrationProvider;
  readonly direction: SyncDirection;

  /** True only when credentials and configuration are actually present. */
  isConfigured(): boolean;

  /** A live check. Must not throw; a failure is a status, not an exception. */
  health(): Promise<{ state: IntegrationHealth; detail?: string; checkedAt: Date }>;

  /** Push one lead. Receives the identity so it can choose create vs update. */
  pushLead?(lead: IntegrationLeadView, identity: ExternalIdentity | null): Promise<SyncOutcome>;

  /** Pull leads changed since a watermark. Paging is the adapter's concern. */
  pullLeads?(since: Date | null, limit: number): Promise<RemoteLead[]>;

  /** Verify an inbound webhook before its body is parsed or trusted. */
  verifyWebhook?(rawBody: string, headers: Record<string, string | undefined>): boolean;
}

/**
 * The subset of a lead an integration may see.
 *
 * Narrower than `LeadRecord` by design: `meta.ip`, the consent evidence and the
 * internal activity trail are not an external CRM's business, and a type that
 * cannot express them cannot leak them.
 */
export type IntegrationLeadView = {
  id: string;
  email: string;
  name: string;
  phone: string;
  company: string;
  status: string;
  qualification: string;
  source: string;
  sourceDetail: string;
  tags: string[];
  createdAt: Date;
  updatedAt: Date;
};

export type IntegrationConfig = {
  provider: IntegrationProvider;
  accountRef: string;
  direction: SyncDirection;
  conflictPolicy: ConflictPolicy;
  enabled: boolean;
  /** Cursor for incremental pulls. Null means "never pulled". */
  pullWatermark: Date | null;
};

/** Retry policy for sync jobs. Longer than the email backoff: a CRM outage lasts. */
export function syncBackoffMs(attempt: number): number {
  const base = 5 * 60_000;
  return Math.min(base * 3 ** Math.max(0, attempt - 1), 24 * 60 * 60 * 1000);
}

export const SYNC_MAX_ATTEMPTS = 6;
