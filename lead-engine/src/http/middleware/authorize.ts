import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { hasScope, isUser, type ApiKeyScope, type UserRole } from '../../contracts';
import { ForbiddenError, UnauthorizedError } from '../../core/errors';

/**
 * 401 and 403 answer different questions: "who are you?" versus "you may not do
 * this". Collapsing them into one status, as the agency API does, makes a client
 * retry with fresh credentials when nothing about its credentials was wrong.
 */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(new UnauthorizedError('This endpoint needs a bearer token or an API key.'));
    return;
  }
  next();
}

/**
 * Scope check for machine callers. `hasScope` (contracts) treats a signed-in
 * user as holding every scope, so this reads the same for both kinds of caller.
 */
export function requireScope(scope: ApiKeyScope): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError('This endpoint needs a bearer token or an API key.'));
      return;
    }
    if (!hasScope(req.auth, scope)) {
      next(new ForbiddenError(`This credential is missing the '${scope}' scope.`));
      return;
    }
    next();
  };
}

/**
 * Role check for people. An API key is not a person — it has no role, so it can
 * never satisfy one. That is deliberate: admin actions should require a human
 * session, not a key that may be sitting in a CI variable.
 */
export function requireRole(...roles: readonly UserRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError('This endpoint needs a bearer token or an API key.'));
      return;
    }
    if (!isUser(req.auth)) {
      next(new ForbiddenError('This action requires a signed-in user, not an API key.'));
      return;
    }
    if (!roles.includes(req.auth.role)) {
      next(new ForbiddenError('Your account does not have access to this action.'));
      return;
    }
    next();
  };
}
