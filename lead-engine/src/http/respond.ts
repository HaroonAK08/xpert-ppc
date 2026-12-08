import type { Response } from 'express';

export type PaginationMeta = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type ApiSuccess<T> = { data: T; meta?: Record<string, unknown> };
export type ApiFailure = { error: { code: string; message: string; details?: unknown; requestId?: string } };

/**
 * One envelope for every route. The existing agency API mixes `{data}`, bare
 * objects and `{error: "string"}`, which forces clients to handle three shapes.
 */
export function ok<T>(res: Response, data: T, meta?: Record<string, unknown>, status = 200): Response {
  const body: ApiSuccess<T> = meta ? { data, meta } : { data };
  return res.status(status).json(body);
}

export function created<T>(res: Response, data: T, meta?: Record<string, unknown>): Response {
  return ok(res, data, meta, 201);
}

export function paginate(page: number, pageSize: number, total: number): PaginationMeta {
  return { page, pageSize, total, totalPages: pageSize > 0 ? Math.ceil(total / pageSize) : 0 };
}
