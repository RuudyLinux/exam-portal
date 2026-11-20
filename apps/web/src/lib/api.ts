import type { ApiErrorBody } from '@exam/shared';

const BASE = import.meta.env.VITE_API_BASE_URL ?? '';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
    readonly correlationId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** File uploads. The browser must set its own multipart boundary. */
  formData?: FormData;
  signal?: AbortSignal;
}

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

/**
 * Single entry point for every API call. Cookies are always sent — the session
 * lives server-side, so there is no token for the client to hold.
 */
export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, formData, signal } = options;

  const headers: Record<string, string> = { Accept: 'application/json' };
  // Content-Type is deliberately omitted for FormData so the browser can add
  // the multipart boundary; setting it by hand produces an unparseable body.
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (csrfToken && method !== 'GET') headers['X-CSRF-Token'] = csrfToken;

  const res = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers,
    credentials: 'include',
    body: formData ?? (body === undefined ? undefined : JSON.stringify(body)),
    signal,
  });

  if (res.status === 204) return undefined as T;

  const text = await res.text();
  const payload: unknown = text ? JSON.parse(text) : null;

  if (!res.ok) {
    const err = (payload as ApiErrorBody | null)?.error;
    throw new ApiError(
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? 'Something went wrong.',
      res.status,
      err?.details,
      err?.correlationId,
    );
  }

  return payload as T;
}

/**
 * A file download that needs the session and CSRF token, which a plain link
 * cannot send for a POST. Errors come back in the same shape as apiFetch.
 */
export async function apiDownload(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown } = {},
): Promise<{ blob: Blob; fileName: string | null }> {
  const { method = 'GET', body } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (csrfToken && method !== 'GET') headers['X-CSRF-Token'] = csrfToken;

  const res = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    let err: ApiErrorBody['error'] | undefined;
    try {
      err = (JSON.parse(text) as ApiErrorBody).error;
    } catch {
      /* not JSON */
    }
    throw new ApiError(
      err?.code ?? 'INTERNAL_ERROR',
      err?.message ?? 'Download failed.',
      res.status,
    );
  }

  const disposition = res.headers.get('content-disposition') ?? '';
  const match = /filename="?([^";]+)"?/.exec(disposition);
  return { blob: await res.blob(), fileName: match?.[1] ?? null };
}

/** Saves a downloaded blob through the browser's normal download flow. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
