import type { NextFunction, Request, Response } from 'express';
import { AppError, isAppError, NotFoundError } from '../../core/errors';
import { logger } from '../../infra/logger';
import type { ApiFailure } from '../respond';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new NotFoundError(`No route matches ${req.method} ${req.path}.`));
}

/**
 * The only place an error becomes a response. Operational errors describe
 * themselves; anything else returns a generic message plus the request id, with
 * the real cause logged server-side.
 */
export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.requestId;

  if (isAppError(error)) {
    const body: ApiFailure = {
      error: { code: error.code, message: error.message, requestId },
    };
    if (error.details !== undefined) body.error.details = error.details;
    if (error.status >= 500) logger.error({ err: error, requestId }, 'operational failure');
    res.status(error.status).json(body);
    return;
  }

  /**
   * body-parser rejects malformed or oversized bodies with an error carrying a
   * 4xx `status`. Falling through to the generic branch answered 500 and logged
   * a full stack as 'unhandled error' — so a loop of `curl -d '{'` against the
   * public capture endpoint floods the error log and the 5xx alarm that pages
   * on-call, while telling the client to retry input that can never succeed.
   */
  const status = clientErrorStatus(error);
  if (status !== null) {
    logger.warn({ requestId, path: req.path, method: req.method, status }, 'malformed request body');
    res.status(status).json({
      error: {
        code: status === 413 ? 'payload_too_large' : 'invalid_body',
        message: status === 413 ? 'The request body is too large.' : 'The request body could not be read as JSON.',
        requestId,
      },
    });
    return;
  }

  logger.error({ err: error, requestId, path: req.path, method: req.method }, 'unhandled error');
  const body: ApiFailure = {
    error: { code: 'internal_error', message: 'Something went wrong. Please try again.', requestId },
  };
  res.status(500).json(body);
}

/** Wraps an async handler so a rejected promise reaches the error handler. */
export function asyncHandler<T extends Request = Request>(
  fn: (req: T, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: T, res: Response, next: NextFunction): void => {
    void Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export { AppError };

/** A 4xx reported by middleware that does not use AppError, e.g. body-parser. */
function clientErrorStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const candidate = (error as { status?: unknown; statusCode?: unknown });
  const raw = typeof candidate.status === 'number' ? candidate.status : candidate.statusCode;
  if (typeof raw !== 'number') return null;
  return raw >= 400 && raw <= 499 ? raw : null;
}
