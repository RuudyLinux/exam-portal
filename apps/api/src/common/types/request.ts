import type { Request } from 'express';
import type { AuthenticatedUser } from '@exam/shared';

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
  /** Set by SessionGuard: the hashed auth_sessions.sid backing this request. */
  sessionId?: string;
  /** Set by SessionGuard: the raw cookie token, needed to derive the CSRF token. */
  sessionToken?: string;
  /** Set by SebGuard once the Safe Exam Browser headers verify. */
  sebVerified?: boolean;
}
