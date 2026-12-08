import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError, ValidationError } from '../../src/core/errors';
import {
  API_KEY_PREFIX,
  API_KEY_PREFIX_LENGTH,
  createApiKeyService,
  hashApiKey,
  safeCompare,
  type ApiKeyCreateAttributes,
  type ApiKeyRecord,
  type ApiKeyRepository,
  type ApiKeySecretRecord,
} from '../../src/modules/apikey/apikey.service';

/**
 * In-memory stand-in for Mongo. The rows are inspected directly, which is the
 * only way to prove the raw key never reaches storage.
 */
type Row = ApiKeySecretRecord;

function createFakeRepository() {
  const rows: Row[] = [];
  let sequence = 0;
  /** Set when `touch` must fail, to prove verification does not depend on it. */
  let touchFails = false;
  const touched: string[] = [];

  const repository: ApiKeyRepository = {
    async create(attributes: ApiKeyCreateAttributes): Promise<ApiKeyRecord> {
      sequence += 1;
      const row: Row = {
        id: `key-${sequence}`,
        label: attributes.label,
        prefix: attributes.prefix,
        scopes: [...attributes.scopes],
        hash: attributes.hash,
        lastUsedAt: null,
        revokedAt: null,
        createdBy: attributes.createdBy,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      rows.push(row);
      const { hash: _hash, ...record } = row;
      return record;
    },

    async findByPrefixWithHash(prefix: string): Promise<ApiKeySecretRecord[]> {
      return rows.filter((row) => row.prefix === prefix).map((row) => ({ ...row }));
    },

    async list(): Promise<ApiKeyRecord[]> {
      return rows.map(({ hash: _hash, ...record }) => record);
    },

    async revoke(id: string, at: Date): Promise<ApiKeyRecord | null> {
      const row = rows.find((candidate) => candidate.id === id);
      if (!row) return null;
      row.revokedAt ??= at;
      const { hash: _hash, ...record } = row;
      return record;
    },

    async touch(id: string, at: Date): Promise<void> {
      if (touchFails) throw new Error('stamping failed');
      touched.push(id);
      const row = rows.find((candidate) => candidate.id === id);
      if (row) row.lastUsedAt = at;
    },
  };

  return {
    repository,
    rows,
    touched,
    failTouch(): void {
      touchFails = true;
    },
  };
}

let fake: ReturnType<typeof createFakeRepository>;
let service: ReturnType<typeof createApiKeyService>;

beforeEach(() => {
  fake = createFakeRepository();
  service = createApiKeyService(fake.repository);
});

async function issue(label = 'Toolkit form') {
  return service.issueKey({ label, scopes: ['capture:write'] });
}

describe('issueKey', () => {
  it('returns the raw key exactly once, in the issue response', async () => {
    const issued = await issue();

    expect(issued.key.startsWith(API_KEY_PREFIX)).toBe(true);
    // lek_ plus 32 random bytes as hex.
    expect(issued.key).toHaveLength(API_KEY_PREFIX.length + 64);
    expect(issued.prefix).toBe(issued.key.slice(0, API_KEY_PREFIX_LENGTH));

    // Nothing else ever hands it back.
    const listed = await service.listKeys();
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(issued.key);
  });

  it('stores a hash, never the raw key', async () => {
    const issued = await issue();
    const stored = fake.rows[0];

    expect(stored?.hash).toBe(createHash('sha256').update(issued.key).digest('hex'));
    expect(stored?.hash).not.toBe(issued.key);
    // A digest cannot be turned back into the key: the whole row carries no copy.
    expect(JSON.stringify(stored)).not.toContain(issued.key.slice(API_KEY_PREFIX_LENGTH));
  });

  it('never exposes the hash through listKeys', async () => {
    await issue();
    const listed = await service.listKeys();
    expect(listed[0]).not.toHaveProperty('hash');
    expect(JSON.stringify(listed)).not.toContain(fake.rows[0]?.hash);
  });

  it('issues a different key every time', async () => {
    const first = await issue('one');
    const second = await issue('two');
    expect(first.key).not.toBe(second.key);
  });

  it('rejects an empty label and an unknown scope', async () => {
    await expect(service.issueKey({ label: '   ', scopes: ['leads:read'] })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      // Deliberately invalid: callers reach this service from JSON, not only from TS.
      service.issueKey({ label: 'Bad', scopes: ['leads:delete' as 'leads:read'] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('records the issuing user and the granted scopes', async () => {
    const issued = await service.issueKey({
      label: 'Reporting',
      scopes: ['leads:read', 'leads:read', 'capture:write'],
      createdBy: 'user-1',
    });
    expect(issued.createdBy).toBe('user-1');
    // Duplicates collapse; a scope granted twice is still granted once.
    expect(issued.scopes).toEqual(['leads:read', 'capture:write']);
  });
});

describe('verifyKey', () => {
  it('accepts the key it issued and returns an api_key identity', async () => {
    const issued = await issue('Toolkit form');
    const auth = await service.verifyKey(issued.key);

    expect(auth).toEqual({
      kind: 'api_key',
      keyId: issued.id,
      label: 'Toolkit form',
      scopes: ['capture:write'],
    });
  });

  it('rejects a wrong key that shares the right prefix', async () => {
    const issued = await issue();
    const forged = `${issued.key.slice(0, API_KEY_PREFIX_LENGTH)}${'0'.repeat(
      issued.key.length - API_KEY_PREFIX_LENGTH,
    )}`;

    expect(forged.slice(0, API_KEY_PREFIX_LENGTH)).toBe(issued.prefix);
    expect(await service.verifyKey(forged)).toBeNull();
  });

  it('rejects a revoked key', async () => {
    const issued = await issue();
    expect(await service.verifyKey(issued.key)).not.toBeNull();

    await service.revokeKey(issued.id);
    expect(await service.verifyKey(issued.key)).toBeNull();
  });

  it('rejects malformed, foreign and empty credentials without touching storage', async () => {
    await issue();
    expect(await service.verifyKey('')).toBeNull();
    expect(await service.verifyKey(undefined)).toBeNull();
    expect(await service.verifyKey('lek_')).toBeNull();
    expect(await service.verifyKey('sk_live_somethingelse')).toBeNull();
    expect(fake.touched).toHaveLength(0);
  });

  /**
   * The behavioural signature of a constant-time compare: `timingSafeEqual`
   * throws on unequal lengths, so an unguarded implementation would turn a
   * truncated stored digest into a 500 instead of a clean rejection.
   */
  it('rejects rather than throws when the stored digest has a different length', async () => {
    const issued = await issue();
    const row = fake.rows[0];
    if (row) row.hash = row.hash.slice(0, 10);

    await expect(service.verifyKey(issued.key)).resolves.toBeNull();
  });

  it('compares in constant time through safeCompare', () => {
    const digest = hashApiKey('lek_abc');
    expect(safeCompare(digest, digest)).toBe(true);
    expect(safeCompare(digest, hashApiKey('lek_abd'))).toBe(false);
    // Length mismatch and empty input are answers, not exceptions.
    expect(safeCompare(digest, digest.slice(0, 8))).toBe(false);
    expect(safeCompare('', '')).toBe(false);
  });

  it('stamps lastUsedAt without making the request wait on it', async () => {
    const issued = await issue();
    await service.verifyKey(issued.key);

    // Let the fire-and-forget write settle.
    await new Promise((resolve) => setImmediate(resolve));
    expect(fake.touched).toEqual([issued.id]);
    expect(fake.rows[0]?.lastUsedAt).toBeInstanceOf(Date);
  });

  it('still authenticates when the usage stamp fails', async () => {
    const issued = await issue();
    fake.failTouch();

    await expect(service.verifyKey(issued.key)).resolves.toMatchObject({ kind: 'api_key' });
    await new Promise((resolve) => setImmediate(resolve));
  });
});

describe('revokeKey', () => {
  it('sets revokedAt and keeps the row as a record of what existed', async () => {
    const issued = await issue();
    const revoked = await service.revokeKey(issued.id);

    expect(revoked.revokedAt).toBeInstanceOf(Date);
    expect(fake.rows).toHaveLength(1);
  });

  it('is idempotent and keeps the first revocation time', async () => {
    const issued = await issue();
    const first = await service.revokeKey(issued.id);
    const second = await service.revokeKey(issued.id);
    expect(second.revokedAt?.getTime()).toBe(first.revokedAt?.getTime());
  });

  it('reports an unknown key as not found', async () => {
    await expect(service.revokeKey('key-404')).rejects.toBeInstanceOf(NotFoundError);
  });
});
