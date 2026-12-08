/** ORCHESTRATOR-OWNED. Identity shapes shared by middleware and route handlers. */

export const USER_ROLES = ['admin', 'agent', 'viewer'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const API_KEY_SCOPES = ['capture:write', 'leads:read', 'leads:write'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export type AuthContext =
  | { kind: 'user'; userId: string; email: string; name: string; role: UserRole }
  /** Server-to-server. Never a person, so it cannot own a lead. */
  | { kind: 'api_key'; keyId: string; label: string; scopes: readonly ApiKeyScope[] };

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function isUser(auth: AuthContext | undefined): auth is Extract<AuthContext, { kind: 'user' }> {
  return auth?.kind === 'user';
}

export function hasScope(auth: AuthContext | undefined, scope: ApiKeyScope): boolean {
  if (!auth) return false;
  if (auth.kind === 'user') return true;
  return auth.scopes.includes(scope);
}
