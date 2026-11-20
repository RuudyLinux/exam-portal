/**
 * Stable machine-readable error codes. The exam runner switches on these to decide
 * what to show a student, so the strings are a contract — never rename one without
 * updating the client.
 */
export const ERROR_CODES = {
  // auth
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  ACCOUNT_INACTIVE: 'ACCOUNT_INACTIVE',
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
  NOT_AUTHENTICATED: 'NOT_AUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  CSRF_INVALID: 'CSRF_INVALID',

  // exam lifecycle
  NOT_ELIGIBLE: 'NOT_ELIGIBLE',
  EXAM_NOT_STARTED: 'EXAM_NOT_STARTED',
  EXAM_WINDOW_CLOSED: 'EXAM_WINDOW_CLOSED',
  ATTEMPTS_EXHAUSTED: 'ATTEMPTS_EXHAUSTED',
  DUPLICATE_SESSION: 'DUPLICATE_SESSION',
  SESSION_ALREADY_SUBMITTED: 'SESSION_ALREADY_SUBMITTED',
  SESSION_TERMINATED: 'SESSION_TERMINATED',
  STALE_REVISION: 'STALE_REVISION',
  BLUEPRINT_INFEASIBLE: 'BLUEPRINT_INFEASIBLE',
  EXAM_LOCKED: 'EXAM_LOCKED',
  EXAM_NOT_PUBLISHABLE: 'EXAM_NOT_PUBLISHABLE',

  // secure browser
  SEB_REQUIRED: 'SEB_REQUIRED',
  SEB_KEY_MISMATCH: 'SEB_KEY_MISMATCH',

  // generic
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export interface ApiErrorBody {
  error: {
    code: ErrorCode | string;
    message: string;
    details?: Record<string, unknown>;
    correlationId?: string;
  };
}
