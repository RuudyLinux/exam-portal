import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AuthenticatedUser } from '@exam/shared';
import { SESSION_COOKIE, type SessionService } from '../auth/session.service';

/** Parses a Cookie header. Values are URL-decoded; a malformed one is skipped, not thrown. */
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      /* skip */
    }
  }
  return out;
}

/**
 * Verifies a cookie-parser signed value ("s:<value>.<hmac>") and returns the
 * value, or null. The comparison is constant-time. A WebSocket handshake does not
 * pass through cookie-parser, so the session cookie has to be checked here, with
 * the same rules, or a socket would be an unauthenticated side door.
 */
export function unsignCookie(raw: string | undefined, secret: string): string | null {
  if (!raw || !raw.startsWith('s:')) return null;
  const body = raw.slice(2);
  const dot = body.lastIndexOf('.');
  if (dot < 1) return null;
  const value = body.slice(0, dot);
  const given = Buffer.from(body.slice(dot + 1));
  const expected = Buffer.from(
    createHmac('sha256', secret).update(value).digest('base64').replace(/=+$/, ''),
  );
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return value;
}

export interface SocketIdentity {
  user: AuthenticatedUser;
}

/** Resolves a handshake's session cookie to a live user, exactly as an HTTP request would be. */
export async function authenticateHandshake(
  cookieHeader: string | undefined,
  secret: string,
  sessions: Pick<SessionService, 'resolve'>,
): Promise<SocketIdentity | null> {
  const token = unsignCookie(parseCookies(cookieHeader)[SESSION_COOKIE], secret);
  if (!token) return null;
  const resolved = await sessions.resolve(token);
  return resolved ? { user: resolved.user } : null;
}
