export const QUESTION_TYPES = ['SINGLE_CORRECT', 'MULTI_CORRECT'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const QUESTION_STATUSES = ['DRAFT', 'ACTIVE', 'RETIRED'] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

export const EXAM_TYPES = [
  'FULL_LENGTH',
  'SUBJECT_WISE',
  'CHAPTER_WISE',
  'PRACTICE',
  'MOCK',
] as const;
export type ExamType = (typeof EXAM_TYPES)[number];

/**
 * DRAFT → READY_FOR_PUBLICATION (staff submit) → PUBLISHED (admin) → LIVE → CLOSED.
 * Admin may also return a submission to DRAFT, or REJECT it (terminal).
 */
export const EXAM_STATUSES = [
  'DRAFT',
  'READY_FOR_PUBLICATION',
  'PUBLISHED',
  'LIVE',
  'CLOSED',
  'CANCELLED',
  'REJECTED',
] as const;
export type ExamStatus = (typeof EXAM_STATUSES)[number];

/** What happened to one submitted version of an exam. */
export const SUBMISSION_OUTCOMES = [
  'PENDING',
  'PUBLISHED',
  'RETURNED',
  'REJECTED',
  'INVALIDATED',
] as const;
export type SubmissionOutcome = (typeof SUBMISSION_OUTCOMES)[number];

export const RESULT_VISIBILITIES = ['IMMEDIATE', 'AFTER_WINDOW', 'MANUAL', 'HIDDEN'] as const;
export type ResultVisibility = (typeof RESULT_VISIBILITIES)[number];

export const SESSION_STATUSES = [
  'IN_PROGRESS',
  'SUBMITTED',
  'AUTO_SUBMITTED',
  'TERMINATED',
  'ABANDONED',
] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

/** The five NEET-style question-palette states. */
export const RESPONSE_STATES = [
  'NOT_VISITED',
  'NOT_ANSWERED',
  'ANSWERED',
  'MARKED',
  'ANSWERED_MARKED',
] as const;
export type ResponseState = (typeof RESPONSE_STATES)[number];

export const RESPONSE_STATE_LABELS: Record<ResponseState, string> = {
  NOT_VISITED: 'Not Visited',
  NOT_ANSWERED: 'Not Answered',
  ANSWERED: 'Answered',
  MARKED: 'Marked for Review',
  ANSWERED_MARKED: 'Answered & Marked for Review',
};

export const MULTI_CORRECT_POLICIES = ['ALL_OR_NOTHING', 'PARTIAL_CREDIT'] as const;
export type MultiCorrectPolicy = (typeof MULTI_CORRECT_POLICIES)[number];

export const ASSIGNMENT_TARGETS = ['STUDENT', 'BATCH', 'CLASS'] as const;
export type AssignmentTarget = (typeof ASSIGNMENT_TARGETS)[number];

export const EVENT_SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
export type EventSeverity = (typeof EVENT_SEVERITIES)[number];

export const SECURITY_EVENT_TYPES = [
  'WINDOW_BLUR',
  'FULLSCREEN_EXIT',
  'REFRESH',
  'NAV_ATTEMPT',
  'NETWORK_DISCONNECT',
  'NETWORK_RECONNECT',
  'DUPLICATE_LOGIN',
  'SEB_MISSING',
  'SEB_KEY_MISMATCH',
  'DEVTOOLS',
  'COPY',
  'PASTE',
  'MULTI_MONITOR',
  'ROLE_MISMATCH_LOGIN',
] as const;
export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];

/** Client heartbeat cadence, and the grace period before a student shows DISCONNECTED. */
export const HEARTBEAT_INTERVAL_MS = 10_000;
export const DISCONNECT_GRACE_MS = 20_000;

/** Monitoring dashboard receives aggregated deltas, never per-student events. */
export const MONITOR_DELTA_INTERVAL_MS = 5_000;

/** Auto-submit sweep cadence for sessions past `ends_at`. */
export const AUTO_SUBMIT_SWEEP_MS = 15_000;

/** Remaining-time thresholds (minutes) at which the runner warns the student. */
export const TIMER_WARNING_MINUTES = [15, 5, 1] as const;
