import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';
import { ValidationError } from '../../core/errors';

type Source = 'body' | 'query' | 'params';

/**
 * Returns EVERY field error, not just the first. The agency API throws away
 * everything after issues[0], which makes a multi-field form impossible to fix
 * in one round trip.
 */
export function validate<T>(schema: ZodType<T>, source: Source = 'body') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || '(root)',
        message: issue.message,
        code: issue.code,
      }));
      next(new ValidationError('Some fields need attention.', details));
      return;
    }
    // Parsed output carries defaults and coercions; downstream reads the clean value.
    Object.defineProperty(req, source, { value: result.data, writable: true, configurable: true });
    next();
  };
}
