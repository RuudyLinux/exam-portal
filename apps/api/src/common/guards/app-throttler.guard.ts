import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import { SESSION_COOKIE } from '../../modules/auth/session.service';

/** Per-session budget for signed-in requests. */
export const SESSION_LIMIT_PER_MINUTE = 1200;
/** Per-address budget for everyone not signed in. */
export const ANONYMOUS_LIMIT_PER_MINUTE = 120;

type Req = { signedCookies?: Record<string, unknown>; ip?: string };

const sessionToken = (req: Req): string | null => {
  const t = req.signedCookies?.[SESSION_COOKIE];
  return typeof t === 'string' && t.length > 0 ? t : null;
};

/** The limit for a request: generous for a signed-in session, tight for an anonymous address. */
export function limitFor(ctx: ExecutionContext): number {
  return sessionToken(ctx.switchToHttp().getRequest<Req>())
    ? SESSION_LIMIT_PER_MINUTE
    : ANONYMOUS_LIMIT_PER_MINUTE;
}

/**
 * Rate limiting that survives a shared address.
 *
 * Every student reaches the API through the same reverse proxy, and many labs sit
 * behind one NAT, so an address is a poor identity for someone who is signed in:
 * a lab of 300 would share a single small budget and be locked out together.
 * Signed-in requests are therefore counted per session. Only a cookie that
 * cookie-parser has verified as signed counts, so a made-up one cannot be used to
 * dodge the per-address limit: it simply fails to verify and is counted by address.
 *
 * Anonymous requests, which is where guessing happens, stay per address, and the
 * sign-in routes keep their own much tighter limit on top.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override getTracker(req: Record<string, unknown>): Promise<string> {
    const token = sessionToken(req as Req);
    if (token) {
      return Promise.resolve(`s:${createHash('sha256').update(token).digest('hex').slice(0, 24)}`);
    }
    return Promise.resolve(String((req as Req).ip ?? 'unknown'));
  }
}
