/**
 * Entity identity across reports.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHY THIS IS THE HARD PART
 * ──────────────────────────────────────────────────────────────────────────
 * History is a series of observations OF THE SAME THING. A CSV export does
 * not say what thing it is. There is no account id in the file, the filename
 * is whatever the browser called it, and a campaign's only handle is a name
 * the advertiser can change on a Tuesday afternoon.
 *
 * So identity here is a STRATEGY, not a fact, and the strategy is recorded on
 * every key it produces. A report that says "CPA rose 40%" is only true if
 * both numbers describe one campaign; if the key was derived from a name, the
 * honest caveat is that a rename would have shown the same thing.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE FAILURE MODES, STATED UP FRONT
 * ──────────────────────────────────────────────────────────────────────────
 * 1. A RENAMED CAMPAIGN LOOKS NEW. Under `campaign_normalized_name`, renaming
 *    "Brand - Exact" to "Brand Exact (2026)" ends one series and starts
 *    another. Nothing detects it. The old series simply stops.
 * 2. TWO CAMPAIGNS NAMED "Brand" COLLIDE unless the account scope separates
 *    them. Every campaign key here is prefixed with its account key, so the
 *    collision moves up one level: it happens when the ACCOUNT key is itself
 *    ambiguous, which is exactly what `account_name_fallback` is.
 * 3. A NAME-DERIVED ACCOUNT KEY IS NOT AN IDENTITY. `CanonicalAccount.name`
 *    is the upload's filename. Two clients who both upload `report.csv` would
 *    share a key and their histories would merge into one meaningless series.
 *    That strategy therefore exists, is marked fragile, and is NOT in the
 *    default chain.
 * 4. CASE AND SPACING ARE DELIBERATELY MERGED. "Brand  Exact" and
 *    "brand exact" are one campaign. This is a choice: exports differ in
 *    whitespace between tools. It is also the one place this module merges
 *    anything, and it does no fuzzy matching beyond it — an edit-distance
 *    match would quietly fuse two genuinely different campaigns.
 */

import { createHash } from 'node:crypto';
import type { CanonicalAccount, CanonicalCampaign } from '../contracts/canonical';

/**
 * `stable` — backed by a platform id or a key the operator declared. Survives
 *   a rename.
 * `fragile` — derived from text the advertiser controls. A rename breaks it,
 *   silently.
 */
export type IdentityStrength = 'stable' | 'fragile';

export type EntityLevel = 'account' | 'campaign';

export type AccountIdentity = {
  level: 'account';
  key: string;
  strategy: string;
  strength: IdentityStrength;
  /** What the key was built from, in words a report can print. */
  basis: string;
};

export type CampaignIdentity = {
  level: 'campaign';
  key: string;
  /** The account this campaign belongs to. Scoping lives in the key itself. */
  accountKey: string;
  strategy: string;
  strength: IdentityStrength;
  basis: string;
};

export type EntityIdentity = AccountIdentity | CampaignIdentity;

/* ---------------------------------------------------------------- *
 * Name handling
 * ---------------------------------------------------------------- */

/**
 * The ONE normalisation applied to a name before it becomes a key.
 *
 * NFKC first, because a full-width or composed character pasted from a
 * spreadsheet is the same name to a human and a different byte string to a
 * Map. Then whitespace collapse and lowercase, because exports differ there
 * for no reason anyone intended.
 *
 * What it deliberately does NOT do: strip "copy", "v2", trailing dates or
 * bracketed suffixes. Each of those is a real renaming convention and each
 * would make two different campaigns share a key.
 */
export function normalizeEntityName(name: string): string {
  return name.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Keys are built from encoded segments joined by `:`.
 *
 * `encodeURIComponent` escapes `:` itself, so no name can forge a segment
 * boundary — a campaign called "a:b" cannot be made to collide with a
 * different account's "b".
 */
function segment(value: string): string {
  return encodeURIComponent(value);
}

/** Long names are hashed so a key stays a key rather than a paragraph. */
function compact(value: string): string {
  if (value.length <= 120) return value;
  return `h_${createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 32)}`;
}

/* ---------------------------------------------------------------- *
 * The strategy contract
 * ---------------------------------------------------------------- */

export type AccountIdentityInput = {
  account: CanonicalAccount;
  /**
   * A key the operator asserts for this account — a CRM id, a workspace slug.
   * The only handle that survives a CSV export, and the only one a user can
   * guarantee is stable, because they chose it.
   */
  declaredKey?: string | null;
};

export type CampaignIdentityInput = {
  campaign: CanonicalCampaign;
  /** Resolved first. A campaign key is meaningless without its account scope. */
  account: AccountIdentity;
  declaredKey?: string | null;
};

/**
 * Pluggable by construction: a strategy is a value, the chain is an argument,
 * and nothing in this module hardcodes which one is used. A deployment that
 * gains real account ids reorders the chain; it does not edit this file.
 */
export type IdentityStrategy<Input, Output> = {
  id: string;
  /** One printable line. Belongs in the report next to any trend it enables. */
  describe: string;
  strength: IdentityStrength;
  /** Written down before the strategy ships, not discovered after. */
  failureModes: readonly string[];
  /** Null when this strategy cannot identify the input at all. The chain moves on. */
  resolve(input: Input): Output | null;
};

export type AccountIdentityStrategy = IdentityStrategy<AccountIdentityInput, AccountIdentity>;
export type CampaignIdentityStrategy = IdentityStrategy<CampaignIdentityInput, CampaignIdentity>;

export type IdentityResolution<T> =
  | { ok: true; identity: T; strategy: string; skipped: string[] }
  | { ok: false; code: 'unresolvable'; message: string; tried: string[] };

/* ---------------------------------------------------------------- *
 * Account strategies
 * ---------------------------------------------------------------- */

/**
 * Platform is always part of an account key.
 *
 * One advertiser's Google and Meta accounts are not one account: their
 * metrics are not the same quantity (see `config/metrics.ts`), so merging
 * their series would produce a CTR that is an average of two different
 * measurements.
 */
function accountKey(strategy: string, platform: string, value: string): string {
  return `acct:${segment(strategy)}:${segment(platform)}:${segment(compact(value))}`;
}

export const DECLARED_ACCOUNT_KEY: AccountIdentityStrategy = {
  id: 'account_declared_key',
  describe: 'An account key supplied by the operator, scoped to the platform.',
  strength: 'stable',
  failureModes: [
    'Two different advertisers given the same declared key merge into one series. Nothing here can detect that; it is the operator’s assertion.',
    'Changing the declared key starts a new series and abandons the old one.',
  ],
  resolve({ account, declaredKey }) {
    const value = typeof declaredKey === 'string' ? declaredKey.trim() : '';
    if (value.length === 0) return null;
    return {
      level: 'account',
      key: accountKey('account_declared_key', account.platform, value),
      strategy: 'account_declared_key',
      strength: 'stable',
      basis: `Operator-declared key "${value}" on ${account.platform}.`,
    };
  },
};

export const PLATFORM_ACCOUNT_ID: AccountIdentityStrategy = {
  id: 'account_platform_id',
  describe: 'The advertising platform’s own account id.',
  strength: 'stable',
  failureModes: [
    'A CSV export does not contain one, so this strategy never resolves for the only source implemented today.',
    'An account migrated to a new platform id starts a new series.',
  ],
  resolve({ account }) {
    const value = typeof account.id === 'string' ? account.id.trim() : '';
    if (value.length === 0) return null;
    return {
      level: 'account',
      key: accountKey('account_platform_id', account.platform, value),
      strategy: 'account_platform_id',
      strength: 'stable',
      basis: `Platform account id "${value}" on ${account.platform}.`,
    };
  },
};

/**
 * NOT in the default chain, and that is the point.
 *
 * `CanonicalAccount.name` is whatever named the upload — in practice a
 * filename. Two clients uploading `report.csv` would land on one key and one
 * merged history. It is exported so a deployment that genuinely has
 * meaningful account names can opt in, with its eyes open.
 */
export const ACCOUNT_NAME_FALLBACK: AccountIdentityStrategy = {
  id: 'account_name_fallback',
  describe: 'A key derived from the account name, scoped to platform and market.',
  strength: 'fragile',
  failureModes: [
    'Two accounts with the same name on one platform and market collide into a single series.',
    'When the name is an upload filename, "report.csv" merges unrelated advertisers.',
    'Renaming the account ends the series and starts a new one.',
  ],
  resolve({ account }) {
    const name = typeof account.name === 'string' ? normalizeEntityName(account.name) : '';
    if (name.length === 0) return null;
    return {
      level: 'account',
      key: accountKey('account_name_fallback', `${account.platform}|${account.market}`, name),
      strategy: 'account_name_fallback',
      strength: 'fragile',
      basis: `Account name "${account.name ?? ''}" on ${account.platform} / ${account.market}. Not unique.`,
    };
  },
};

/**
 * Declared key before platform id, on purpose.
 *
 * When both exist and disagree, the operator is asserting that these reports
 * belong to one client. Overriding that with a platform id would split a
 * history the user has deliberately joined — for instance after an account
 * was recreated under a new id.
 */
export const DEFAULT_ACCOUNT_STRATEGIES: readonly AccountIdentityStrategy[] = [
  DECLARED_ACCOUNT_KEY,
  PLATFORM_ACCOUNT_ID,
];

/* ---------------------------------------------------------------- *
 * Campaign strategies
 * ---------------------------------------------------------------- */

function campaignKey(strategy: string, account: AccountIdentity, value: string): string {
  return `camp:${segment(account.key)}:${segment(strategy)}:${segment(compact(value))}`;
}

export const DECLARED_CAMPAIGN_KEY: CampaignIdentityStrategy = {
  id: 'campaign_declared_key',
  describe: 'A campaign key supplied by the operator, scoped to the account key.',
  strength: 'stable',
  failureModes: ['Reusing a declared key for a different campaign merges two series.'],
  resolve({ account, declaredKey }) {
    const value = typeof declaredKey === 'string' ? declaredKey.trim() : '';
    if (value.length === 0) return null;
    return {
      level: 'campaign',
      key: campaignKey('campaign_declared_key', account, value),
      accountKey: account.key,
      strategy: 'campaign_declared_key',
      strength: 'stable',
      basis: `Operator-declared campaign key "${value}" under ${account.key}.`,
    };
  },
};

export const PLATFORM_CAMPAIGN_ID: CampaignIdentityStrategy = {
  id: 'campaign_platform_id',
  describe: 'The advertising platform’s own campaign id, scoped to the account key.',
  strength: 'stable',
  failureModes: [
    'Most CSV exports omit the id column, so this strategy does not resolve for them.',
    'A campaign copied rather than edited gets a new id and so a new series, which is correct but looks like a loss of history.',
  ],
  resolve({ campaign, account }) {
    const value = typeof campaign.id === 'string' ? campaign.id.trim() : '';
    if (value.length === 0) return null;
    return {
      level: 'campaign',
      key: campaignKey('campaign_platform_id', account, value),
      accountKey: account.key,
      strategy: 'campaign_platform_id',
      strength: 'stable',
      basis: `Platform campaign id "${value}" under ${account.key}.`,
    };
  },
};

/**
 * The last resort, and in practice the only one a CSV reaches.
 *
 * Marked fragile so every series built on it can be labelled as such. A trend
 * drawn across a rename is not a trend, and the only defence available is to
 * say which kind of key the series was keyed on.
 */
export const NORMALIZED_CAMPAIGN_NAME: CampaignIdentityStrategy = {
  id: 'campaign_normalized_name',
  describe: 'The campaign name, NFKC-normalised and lowercased, scoped to the account key.',
  strength: 'fragile',
  failureModes: [
    'A renamed campaign produces a new key. The old series ends and nothing marks the break.',
    'Two campaigns named "Brand" in ONE account collide. The account scope separates different accounts, not duplicates inside one.',
    'An empty or whitespace-only name cannot be identified at all; this strategy returns null rather than inventing a key.',
  ],
  resolve({ campaign, account }) {
    const name = normalizeEntityName(campaign.name);
    if (name.length === 0) return null;
    return {
      level: 'campaign',
      key: campaignKey('campaign_normalized_name', account, name),
      accountKey: account.key,
      strategy: 'campaign_normalized_name',
      strength: 'fragile',
      basis: `Campaign name "${campaign.name}" under ${account.key}. A rename breaks this key.`,
    };
  },
};

export const DEFAULT_CAMPAIGN_STRATEGIES: readonly CampaignIdentityStrategy[] = [
  DECLARED_CAMPAIGN_KEY,
  PLATFORM_CAMPAIGN_ID,
  NORMALIZED_CAMPAIGN_NAME,
];

/* ---------------------------------------------------------------- *
 * Resolution
 * ---------------------------------------------------------------- */

function runChain<Input, Output>(
  input: Input,
  strategies: readonly IdentityStrategy<Input, Output>[],
  label: string,
): IdentityResolution<Output> {
  const skipped: string[] = [];
  for (const strategy of strategies) {
    const identity = strategy.resolve(input);
    if (identity) return { ok: true, identity, strategy: strategy.id, skipped };
    skipped.push(strategy.id);
  }
  // Refusing is the only honest outcome. A generated key would produce a
  // series of one observation per upload, each looking like a new entity,
  // and the history would grow without ever comparing anything.
  return {
    ok: false,
    code: 'unresolvable',
    message:
      `No ${label} identity strategy could produce a key. Tried: ${skipped.join(', ') || 'none'}. ` +
      'Without a stable key the observation cannot be stored as history.',
    tried: skipped,
  };
}

export function resolveAccountIdentity(
  input: AccountIdentityInput,
  strategies: readonly AccountIdentityStrategy[] = DEFAULT_ACCOUNT_STRATEGIES,
): IdentityResolution<AccountIdentity> {
  return runChain(input, strategies, 'account');
}

export function resolveCampaignIdentity(
  input: CampaignIdentityInput,
  strategies: readonly CampaignIdentityStrategy[] = DEFAULT_CAMPAIGN_STRATEGIES,
): IdentityResolution<CampaignIdentity> {
  return runChain(input, strategies, 'campaign');
}

/**
 * Every strategy's failure modes, for a report or a doc to print.
 *
 * Kept as data rather than prose in a markdown file so it cannot drift away
 * from the code that implements it.
 */
export function describeIdentityStrategies(): {
  level: EntityLevel;
  id: string;
  describe: string;
  strength: IdentityStrength;
  inDefaultChain: boolean;
  failureModes: readonly string[];
}[] {
  const accountDefaults = new Set(DEFAULT_ACCOUNT_STRATEGIES.map((strategy) => strategy.id));
  const campaignDefaults = new Set(DEFAULT_CAMPAIGN_STRATEGIES.map((strategy) => strategy.id));
  const accounts: AccountIdentityStrategy[] = [DECLARED_ACCOUNT_KEY, PLATFORM_ACCOUNT_ID, ACCOUNT_NAME_FALLBACK];
  const campaigns: CampaignIdentityStrategy[] = [DECLARED_CAMPAIGN_KEY, PLATFORM_CAMPAIGN_ID, NORMALIZED_CAMPAIGN_NAME];
  return [
    ...accounts.map((strategy) => ({
      level: 'account' as const,
      id: strategy.id,
      describe: strategy.describe,
      strength: strategy.strength,
      inDefaultChain: accountDefaults.has(strategy.id),
      failureModes: strategy.failureModes,
    })),
    ...campaigns.map((strategy) => ({
      level: 'campaign' as const,
      id: strategy.id,
      describe: strategy.describe,
      strength: strategy.strength,
      inDefaultChain: campaignDefaults.has(strategy.id),
      failureModes: strategy.failureModes,
    })),
  ];
}
