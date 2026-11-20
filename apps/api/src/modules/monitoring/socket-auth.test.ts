import { describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import { authenticateHandshake, parseCookies, unsignCookie } from './socket-auth';

const SECRET = 's'.repeat(64);
const sign = (value: string, secret = SECRET) =>
  `s:${value}.${createHmac('sha256', secret).update(value).digest('base64').replace(/=+$/, '')}`;

describe('parseCookies', () => {
  it('splits a header and decodes values', () => {
    expect(parseCookies('a=1; exam_sid=s%3Aabc.def; b=hello%20world')).toEqual({
      a: '1',
      exam_sid: 's:abc.def',
      b: 'hello world',
    });
  });

  it('copes with nothing, junk and bad escapes without throwing', () => {
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies('')).toEqual({});
    expect(parseCookies('novalue; =x; ok=1; bad=%E0%A4%A')).toEqual({ ok: '1' });
  });
});

describe('unsignCookie', () => {
  it('returns the value for a correctly signed cookie', () => {
    expect(unsignCookie(sign('token123'), SECRET)).toBe('token123');
  });

  it('refuses a signature made with another secret', () => {
    expect(unsignCookie(sign('token123', 'x'.repeat(64)), SECRET)).toBeNull();
  });

  it('refuses a tampered value, a missing signature and an unsigned cookie', () => {
    const good = sign('token123');
    expect(unsignCookie(good.replace('token123', 'token124'), SECRET)).toBeNull();
    expect(unsignCookie('s:token123', SECRET)).toBeNull();
    expect(unsignCookie('s:token123.', SECRET)).toBeNull();
    expect(unsignCookie('token123', SECRET)).toBeNull();
    expect(unsignCookie(undefined, SECRET)).toBeNull();
    expect(unsignCookie('', SECRET)).toBeNull();
  });

  it('does not throw on a signature of the wrong length', () => {
    expect(unsignCookie('s:token123.short', SECRET)).toBeNull();
    expect(unsignCookie(`s:token123.${'A'.repeat(200)}`, SECRET)).toBeNull();
  });
});

describe('authenticateHandshake', () => {
  const user = { id: '1', role: 'STUDENT', permissions: [] };

  it('resolves a valid signed session cookie to its user', async () => {
    const sessions = { resolve: vi.fn().mockResolvedValue({ user }) };
    const out = await authenticateHandshake(
      `exam_sid=${encodeURIComponent(sign('tok'))}`,
      SECRET,
      sessions as never,
    );
    expect(out?.user).toBe(user);
    expect(sessions.resolve).toHaveBeenCalledWith('tok');
  });

  it('never consults the session store for an unsigned or forged cookie', async () => {
    const sessions = { resolve: vi.fn() };
    expect(await authenticateHandshake('exam_sid=tok', SECRET, sessions as never)).toBeNull();
    expect(
      await authenticateHandshake(
        `exam_sid=${encodeURIComponent(sign('tok', 'other'))}`,
        SECRET,
        sessions as never,
      ),
    ).toBeNull();
    expect(await authenticateHandshake(undefined, SECRET, sessions as never)).toBeNull();
    expect(sessions.resolve).not.toHaveBeenCalled();
  });

  it('returns null when the session is revoked or expired', async () => {
    const sessions = { resolve: vi.fn().mockResolvedValue(null) };
    expect(
      await authenticateHandshake(
        `exam_sid=${encodeURIComponent(sign('tok'))}`,
        SECRET,
        sessions as never,
      ),
    ).toBeNull();
  });
});
