import { ApiError } from '@/lib/reports';

/**
 * The JSON client for the single-request tools.
 *
 * `lib/reports.ts` already does this properly for the grader: raw `fetch`
 * rejections become a readable message, and the body is read as text first so
 * an HTML 502 or an empty 413 cannot surface as `SyntaxError`. Every other
 * call site in the app parsed `response.json()` directly and showed the
 * browser's own wording — or, in `page-tool-forms.tsx`, nothing at all.
 *
 * `ApiError` is imported rather than redeclared. The small amount of transport
 * code below is a deliberate copy while `reports.ts` is being changed
 * elsewhere; it should be collapsed into one module once that work lands.
 */

export const TOOLS_API_URL = process.env.NEXT_PUBLIC_TOOLS_API_URL ?? 'http://localhost:4000';

async function readBody(response: Response): Promise<Record<string, unknown> | null> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    return null;
  }
  if (!text.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** POST JSON to a tools-API path and return the parsed body, or throw `ApiError`. */
export async function postJson<T>(path: string, body: unknown, fallback: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${TOOLS_API_URL}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(
      'The service could not be reached. This is usually a connection problem rather than a problem with what you entered.',
      { kind: 'network' },
    );
  }

  const payload = await readBody(response);

  if (!response.ok) {
    const stated = typeof payload?.error === 'string' ? payload.error : null;
    if (stated) throw new ApiError(stated, { kind: 'http', status: response.status });
    throw new ApiError(
      response.status >= 500
        ? `${fallback} The service answered with an error (${response.status}) and no explanation, which usually means it is temporarily unavailable.`
        : `${fallback} The service rejected the request (${response.status}).`,
      { kind: 'http', status: response.status },
    );
  }

  if (payload === null) {
    throw new ApiError(`${fallback} The answer came back in a form this page could not read.`, {
      kind: 'malformed',
      status: response.status,
    });
  }
  return payload as unknown as T;
}

/** POST JSON where the endpoint answers with a JSON array. */
export async function postJsonArray<T>(path: string, body: unknown, fallback: string): Promise<T[]> {
  let response: Response;
  try {
    response = await fetch(`${TOOLS_API_URL}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(
      'The service could not be reached. This is usually a connection problem rather than a problem with what you entered.',
      { kind: 'network' },
    );
  }

  let text = '';
  try {
    text = await response.text();
  } catch {
    /* handled by the status check below */
  }

  let parsed: unknown = null;
  if (text.trim()) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }

  if (!response.ok) {
    const stated =
      parsed && typeof parsed === 'object' && typeof (parsed as Record<string, unknown>).error === 'string'
        ? ((parsed as Record<string, unknown>).error as string)
        : null;
    throw new ApiError(stated ?? `${fallback} The service rejected the request (${response.status}).`, {
      kind: 'http',
      status: response.status,
    });
  }

  if (!Array.isArray(parsed)) {
    throw new ApiError(`${fallback} The answer came back in a form this page could not read.`, {
      kind: 'malformed',
      status: response.status,
    });
  }
  return parsed as T[];
}

export function messageFor(cause: unknown, fallback: string): string {
  if (cause instanceof Error && cause.message) return cause.message;
  return fallback;
}
