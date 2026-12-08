import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { USER_ROLES, type AuthContext, type UserRole } from '../../contracts';
import { env } from '../../config/env';
import { logger } from '../../infra/logger';
import { apiKeyService } from '../../modules/apikey/apikey.service';

/* ------------------------------------------------------------------ *
 * JWT (HS256) — hand-rolled on node:crypto
 * ------------------------------------------------------------------ *
 * `jsonwebtoken` is not a dependency and is not worth one for a single
 * algorithm. HS256 is a SHA-256 HMAC over `header.payload`, so the whole
 * implementation is the three functions below. Keeping it here also keeps the
 * two mistakes that matter visible: `alg` is never read from the token (that is
 * how "alg": "none" forgeries get in), and the signature is compared in
 * constant time.
 */

export type JwtPayload = {
  sub: string;
  email?: string;
  name?: string;
  role?: string;
  /** Seconds since the epoch, as the JWT spec requires. */
  exp?: number;
  iat?: number;
  nbf?: number;
  [claim: string]: unknown;
};

function encodeSegment(value: object): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

/** Test and tooling helper; the engine does not mint user tokens yet. */
/**
 * Longest token this API will honour. There is no revocation list for user
 * tokens, so a 100-year `exp` was effectively a permanent credential.
 */
export const MAX_TOKEN_LIFETIME_SECONDS = 24 * 60 * 60;

export function signJwt(
  payload: Omit<JwtPayload, 'iat' | 'exp'>,
  expiresInSeconds = 3600,
  secret: string = env.JWT_SECRET,
): string {
  const issuedAt = Math.floor(Date.now() / 1000);
  const body = encodeSegment({ ...payload, iat: issuedAt, exp: issuedAt + expiresInSeconds });
  const header = encodeSegment({ alg: 'HS256', typ: 'JWT' });
  return `${header}.${body}.${sign(`${header}.${body}`, secret)}`;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

/**
 * Null for every failure — bad shape, wrong signature, expired, not yet valid.
 * The algorithm is fixed at HS256 by this function rather than taken from the
 * token's own header, so a token that asks to be verified with "none" or with
 * an asymmetric algorithm is simply a token whose signature does not match.
 */
export function verifyJwt(token: string, secret: string = env.JWT_SECRET): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;
  if (!header || !body || !signature) return null;

  if (!safeEqual(signature, sign(`${header}.${body}`, secret))) return null;

  let payload: JwtPayload;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) return null;
    payload = decoded as JwtPayload;
  } catch {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  // Expiry is required, not optional: a token with no `exp` never ages out.
  if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
  if (typeof payload.iat !== 'number' || payload.iat > now + 60) return null;
  // Reject a lifetime longer than the cap, whatever the signer asked for.
  if (payload.exp - payload.iat > MAX_TOKEN_LIFETIME_SECONDS) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > now) return null;
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) return null;

  return payload;
}

/* ------------------------------------------------------------------ *
 * Middleware
 * ------------------------------------------------------------------ */

function isUserRole(value: unknown): value is UserRole {
  return typeof value === 'string' && (USER_ROLES as readonly string[]).includes(value);
}

function userFromPayload(payload: JwtPayload): AuthContext | null {
  // A token without a recognised role is not half-authenticated; it is unusable,
  // because every authorisation decision below needs the role to exist.
  if (!isUserRole(payload.role)) return null;
  return {
    kind: 'user',
    userId: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    name: typeof payload.name === 'string' ? payload.name : '',
    role: payload.role,
  };
}

function bearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header) return null;
  const [scheme, ...rest] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer') return null;
  const token = rest.join(' ').trim();
  return token.length > 0 ? token : null;
}

export type Authenticator = {
  verifyApiKey: (raw: string) => Promise<AuthContext | null>;
  verifyToken: (token: string) => JwtPayload | null;
};

/**
 * Populates `req.auth` and nothing else. It never rejects: a public route must
 * still work for an anonymous caller, and a route that needs an identity says so
 * with `requireAuth`. Splitting the two is what stops "forgot to authenticate"
 * from reading as "allowed".
 */
export function createAuthenticate(deps: Partial<Authenticator> = {}) {
  const verifyApiKey = deps.verifyApiKey ?? ((raw: string) => apiKeyService().verifyKey(raw));
  const verifyToken = deps.verifyToken ?? ((token: string) => verifyJwt(token));

  return async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      const token = bearerToken(req);
      if (token) {
        const payload = verifyToken(token);
        const user = payload ? userFromPayload(payload) : null;
        if (user) {
          req.auth = user;
          next();
          return;
        }
      }

      const rawKey = req.header('x-api-key');
      if (rawKey) {
        const context = await verifyApiKey(rawKey);
        if (context) req.auth = context;
      }
      next();
    } catch (error) {
      // A credential store that is down must not look like a valid credential.
      // Leaving `req.auth` unset degrades to anonymous, which `requireAuth`
      // turns into a 401 — a failure that is visible rather than an accidental grant.
      logger.warn({ err: error, requestId: req.requestId }, 'authentication lookup failed');
      next();
    }
  };
}

export const authenticate = createAuthenticate();
