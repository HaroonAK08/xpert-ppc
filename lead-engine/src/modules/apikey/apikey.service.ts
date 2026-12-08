import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import mongoose from 'mongoose';
import { API_KEY_SCOPES, type ApiKeyScope, type AuthContext } from '../../contracts';
import { NotFoundError, ValidationError } from '../../core/errors';
import { logger } from '../../infra/logger';
import { ApiKey, type ApiKeyAttributes } from './apikey.model';

/** Every raw key starts with this, so a leaked key is recognisable in a log or a paste. */
export const API_KEY_PREFIX = 'lek_';
/** Characters of the raw key kept in clear for lookup and display. */
export const API_KEY_PREFIX_LENGTH = 8;
const API_KEY_BYTES = 32;

/* ------------------------------------------------------------------ *
 * Records
 * ------------------------------------------------------------------ */

/** What the outside world may see. There is no `hash` field here on purpose. */
export type ApiKeyRecord = {
  id: string;
  label: string;
  prefix: string;
  scopes: ApiKeyScope[];
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
};

/** Only verification may hold this shape, and only for the length of one compare. */
export type ApiKeySecretRecord = ApiKeyRecord & { hash: string };

/**
 * The single response that ever contains `key`. It cannot be produced again:
 * the database holds a SHA-256 digest, and digests do not invert. A lost key is
 * replaced by issuing a new one and revoking the old.
 */
export type IssuedApiKey = ApiKeyRecord & { key: string };

export type IssueApiKeyInput = {
  label: string;
  scopes: readonly ApiKeyScope[];
  createdBy?: string;
};

/* ------------------------------------------------------------------ *
 * Repository
 * ------------------------------------------------------------------ */

export type ApiKeyCreateAttributes = {
  label: string;
  hash: string;
  prefix: string;
  scopes: ApiKeyScope[];
  createdBy: string;
};

export interface ApiKeyRepository {
  create(attributes: ApiKeyCreateAttributes): Promise<ApiKeyRecord>;
  /** May return several rows: the 8-character prefix is short enough to collide. */
  findByPrefixWithHash(prefix: string): Promise<ApiKeySecretRecord[]>;
  list(): Promise<ApiKeyRecord[]>;
  revoke(id: string, at: Date): Promise<ApiKeyRecord | null>;
  touch(id: string, at: Date): Promise<void>;
}

type ApiKeyLean = ApiKeyAttributes & {
  _id: mongoose.Types.ObjectId;
  hash?: string;
  createdAt?: Date;
  updatedAt?: Date;
};

function toRecord(document: ApiKeyLean): ApiKeyRecord {
  return {
    id: document._id.toString(),
    label: document.label,
    prefix: document.prefix,
    // The enum is enforced by the schema; this is the one place it re-enters types.
    scopes: [...(document.scopes ?? [])] as ApiKeyScope[],
    lastUsedAt: document.lastUsedAt ?? null,
    revokedAt: document.revokedAt ?? null,
    createdBy: document.createdBy ?? '',
    createdAt: document.createdAt ?? new Date(0),
    updatedAt: document.updatedAt ?? new Date(0),
  };
}

export function createApiKeyRepository(model = ApiKey): ApiKeyRepository {
  return {
    async create(attributes) {
      const document = await model.create(attributes);
      return toRecord(document.toObject() as ApiKeyLean);
    },

    async findByPrefixWithHash(prefix) {
      const rows = await model.find({ prefix }).select('+hash').lean<ApiKeyLean[]>().exec();
      return rows.map((row) => ({ ...toRecord(row), hash: row.hash ?? '' }));
    },

    async list() {
      const rows = await model.find({}).sort({ createdAt: -1 }).lean<ApiKeyLean[]>().exec();
      return rows.map(toRecord);
    },

    async revoke(id, at) {
      if (!mongoose.isValidObjectId(id)) return null;
      // Already-revoked keys keep their original timestamp: the first revocation
      // is the fact worth auditing, a repeated call is not a new event.
      const updated = await model
        .findOneAndUpdate({ _id: id, revokedAt: null }, { $set: { revokedAt: at } }, { new: true })
        .lean<ApiKeyLean | null>()
        .exec();
      if (updated) return toRecord(updated);

      const existing = await model.findById(id).lean<ApiKeyLean | null>().exec();
      return existing ? toRecord(existing) : null;
    },

    async touch(id, at) {
      if (!mongoose.isValidObjectId(id)) return;
      await model.updateOne({ _id: id }, { $set: { lastUsedAt: at } }).exec();
    },
  };
}

/* ------------------------------------------------------------------ *
 * Hashing
 * ------------------------------------------------------------------ */

/** Not a password: a 256-bit random value needs no stretching, only a digest. */
export function hashApiKey(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

/**
 * Constant-time comparison. A plain `===` leaks, through how long it takes to
 * fail, how many leading characters of a guess were right — enough to recover a
 * digest one byte at a time. `timingSafeEqual` throws on unequal lengths, which
 * would both crash the request and leak the length, so the guard comes first.
 */
export function safeCompare(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

/* ------------------------------------------------------------------ *
 * Service
 * ------------------------------------------------------------------ */

export function createApiKeyService(repository: ApiKeyRepository = createApiKeyRepository()) {
  return {
    /**
     * Returns the raw key ONCE. Nothing stores it, nothing logs it, and no
     * later call can produce it again — only its SHA-256 digest is persisted.
     * The caller must show it to the operator immediately or lose it.
     */
    async issueKey(input: IssueApiKeyInput): Promise<IssuedApiKey> {
      const label = input.label.trim();
      if (!label) throw new ValidationError('An API key needs a label so it can be recognised later.');

      const scopes = [...new Set(input.scopes)];
      const unknown = scopes.filter((scope) => !API_KEY_SCOPES.includes(scope));
      if (unknown.length > 0) {
        throw new ValidationError('Unknown API key scope.', { scopes: unknown });
      }

      const raw = `${API_KEY_PREFIX}${randomBytes(API_KEY_BYTES).toString('hex')}`;
      const record = await repository.create({
        label,
        hash: hashApiKey(raw),
        prefix: raw.slice(0, API_KEY_PREFIX_LENGTH),
        scopes,
        createdBy: input.createdBy ?? '',
      });

      return { ...record, key: raw };
    },

    /**
     * Null for anything that is not a live key: unknown, malformed, revoked.
     * The caller cannot tell which, because telling it apart is free
     * reconnaissance for whoever is guessing.
     */
    async verifyKey(raw: string | undefined | null): Promise<AuthContext | null> {
      const candidate = (raw ?? '').trim();
      if (!candidate.startsWith(API_KEY_PREFIX) || candidate.length <= API_KEY_PREFIX_LENGTH) return null;

      const digest = hashApiKey(candidate);
      const rows = await repository.findByPrefixWithHash(candidate.slice(0, API_KEY_PREFIX_LENGTH));

      // Every row is compared, so the work done does not depend on which row matched.
      let matched: ApiKeySecretRecord | null = null;
      for (const row of rows) {
        if (safeCompare(row.hash, digest)) matched = row;
      }
      if (!matched || matched.revokedAt !== null) return null;

      // Fire and forget: a usage stamp is diagnostic, and making the request wait
      // on it (or fail with it) would trade authentication for bookkeeping.
      void repository.touch(matched.id, new Date()).catch((error: unknown) => {
        logger.warn({ err: error, keyId: matched?.id }, 'failed to stamp api key lastUsedAt');
      });

      return { kind: 'api_key', keyId: matched.id, label: matched.label, scopes: matched.scopes };
    },

    async revokeKey(id: string): Promise<ApiKeyRecord> {
      const revoked = await repository.revoke(id, new Date());
      if (!revoked) throw new NotFoundError('That API key does not exist.');
      return revoked;
    },

    /** Never includes `hash`: the record type has no such field. */
    listKeys(): Promise<ApiKeyRecord[]> {
      return repository.list();
    },
  };
}

export type ApiKeyService = ReturnType<typeof createApiKeyService>;

/** Default instance for the application; tests build their own with a fake repository. */
let defaultService: ApiKeyService | null = null;

export function apiKeyService(): ApiKeyService {
  defaultService ??= createApiKeyService();
  return defaultService;
}
