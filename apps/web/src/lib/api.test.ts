import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { apiFetch, ApiError, setCsrfToken } from './api';

const mockFetch = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
  mockFetch.mockReset();
  setCsrfToken(null);
});

afterEach(() => vi.unstubAllGlobals());

const ok = (body: unknown) =>
  Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(body)) });

describe('apiFetch', () => {
  it('prefixes the versioned API path and sends cookies', async () => {
    mockFetch.mockReturnValue(ok({ hello: 'world' }));

    await apiFetch('/health');

    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe('/api/v1/health');
    expect(init.credentials).toBe('include');
  });

  it('attaches the CSRF token to mutating requests only', async () => {
    setCsrfToken('tok123');
    mockFetch.mockReturnValue(ok({}));

    await apiFetch('/x', { method: 'POST', body: { a: 1 } });
    expect(mockFetch.mock.calls[0]![1].headers['X-CSRF-Token']).toBe('tok123');

    await apiFetch('/x');
    expect(mockFetch.mock.calls[1]![1].headers['X-CSRF-Token']).toBeUndefined();
  });

  it('converts the documented error body into an ApiError', async () => {
    mockFetch.mockReturnValue(
      Promise.resolve({
        ok: false,
        status: 403,
        text: () =>
          Promise.resolve(
            JSON.stringify({ error: { code: 'SEB_REQUIRED', message: 'Use Safe Exam Browser.' } }),
          ),
      }),
    );

    await expect(apiFetch('/exam-session/1')).rejects.toMatchObject({
      code: 'SEB_REQUIRED',
      status: 403,
    });
    await expect(apiFetch('/exam-session/1')).rejects.toBeInstanceOf(ApiError);
  });

  it('handles 204 with no body', async () => {
    mockFetch.mockReturnValue(Promise.resolve({ ok: true, status: 204 }));
    await expect(apiFetch('/logout', { method: 'POST' })).resolves.toBeUndefined();
  });
});
