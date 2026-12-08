/**
 * Operational errors are expected conditions a client caused or can fix; they are
 * safe to describe. Anything else is a bug and must not leak its message outward.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly isOperational = true;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    this.code = code;
    this.details = details;
    Error.captureStackTrace?.(this, new.target);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'The request could not be validated.', details?: unknown) {
    super(400, 'validation_error', message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required.') {
    super(401, 'unauthorized', message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have access to this resource.') {
    super(403, 'forbidden', message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not found.') {
    super(404, 'not_found', message);
  }
}

/** A uniqueness or state conflict — a duplicate lead, a re-used idempotency key. */
export class ConflictError extends AppError {
  constructor(message = 'That conflicts with something that already exists.', details?: unknown) {
    super(409, 'conflict', message, details);
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Too many requests. Try again shortly.') {
    super(429, 'rate_limited', message);
  }
}

/** A dependency we do not control failed: the mail provider, a webhook target. */
export class ExternalServiceError extends AppError {
  constructor(message = 'An upstream service failed.', details?: unknown) {
    super(502, 'external_service_error', message, details);
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
