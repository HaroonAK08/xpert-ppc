import type { Request, RequestHandler, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { RateLimitError } from '../../core/errors';

export type LimiterOptions = {
  windowMs: number;
  limit: number;
  message?: string;
};

/**
 * One factory so every limiter answers in the same envelope. The default
 * express-rate-limit handler writes its own body, which would make 429 the only
 * status on the API whose shape a client has to special-case.
 *
 * Keyed on `req.ip`, which is the real client because the app sets
 * `trust proxy` for the Hostinger/Nginx hop in front of it.
 */
export function createLimiter(options: LimiterOptions): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req: Request) => req.ip ?? 'unknown',
    handler: (_req: Request, _res: Response, next) => {
      next(new RateLimitError(options.message));
    },
  });
}

/**
 * Deliberately strict. `/capture` is unauthenticated and writes to the database,
 * so it is the cheapest thing on the API to abuse; ten submissions from one
 * address in ten minutes is already far more than a real visitor produces.
 */
export const captureLimiter: RequestHandler = createLimiter({
  windowMs: 10 * 60 * 1000,
  limit: 10,
  message: 'Too many submissions from this address. Try again in a few minutes.',
});

/** General ceiling for authenticated API traffic: generous, but not unbounded. */
export const apiLimiter: RequestHandler = createLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 120,
});
