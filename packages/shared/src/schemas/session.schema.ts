import { z } from 'zod';
import type { ResponseState } from '../constants/exam.js';

/**
 * Derives the palette state from what the student actually did. The server and
 * the runner both call this, so a client can never send, and the server never
 * has to trust, a state that contradicts the selection (for example "Answered"
 * with nothing selected).
 *
 * NOT_VISITED is not derivable: it means the question was never opened, which
 * is the pre-seeded state and is only ever left by a write.
 */
export function deriveResponseState(selectedCount: number, marked: boolean): ResponseState {
  if (selectedCount > 0) return marked ? 'ANSWERED_MARKED' : 'ANSWERED';
  return marked ? 'MARKED' : 'NOT_ANSWERED';
}

export const isMarked = (state: ResponseState): boolean =>
  state === 'MARKED' || state === 'ANSWERED_MARKED';

const id = z.string().regex(/^\d{1,18}$/, 'Invalid id');

export const startExamSchema = z.object({ examId: id });
export type StartExamInput = z.infer<typeof startExamSchema>;

export const saveResponseSchema = z.object({
  paperQuestionId: id,
  selectedOptionIds: z.array(id).max(8),
  marked: z.boolean(),
  /**
   * Client-side monotonic counter per question. The server applies a write only
   * if it is newer than what is stored, so a retried or replayed write can be
   * sent any number of times and lands exactly once.
   */
  revision: z.number().int().min(1).max(1_000_000),
  timeSpentMs: z.number().int().min(0).max(86_400_000).default(0),
});
export type SaveResponseInput = z.infer<typeof saveResponseSchema>;

export const BULK_RESPONSE_LIMIT = 300;
export const bulkResponseSchema = z.object({
  responses: z.array(saveResponseSchema).min(1).max(BULK_RESPONSE_LIMIT),
});
export type BulkResponseInput = z.infer<typeof bulkResponseSchema>;

export const heartbeatSchema = z.object({
  answered: z.number().int().min(0).max(1000).optional(),
  unanswered: z.number().int().min(0).max(1000).optional(),
  marked: z.number().int().min(0).max(1000).optional(),
});
export type HeartbeatInput = z.infer<typeof heartbeatSchema>;

/** Events a browser may report. The rest are raised by the server, never by the client. */
export const CLIENT_EVENT_TYPES = [
  'WINDOW_BLUR',
  'FULLSCREEN_EXIT',
  'REFRESH',
  'NAV_ATTEMPT',
  'NETWORK_DISCONNECT',
  'NETWORK_RECONNECT',
  'DEVTOOLS',
  'COPY',
  'PASTE',
  'MULTI_MONITOR',
] as const;

export const clientSecurityEventSchema = z.object({
  type: z.enum(CLIENT_EVENT_TYPES),
  clientTs: z.coerce.date().optional(),
  details: z.record(z.unknown()).optional(),
});
export type ClientSecurityEventInput = z.infer<typeof clientSecurityEventSchema>;

export const submitExamSchema = z.object({ confirm: z.literal(true) });

export interface SessionClock {
  serverNow: string;
  endsAt: string;
  remainingSec: number;
}

/** A question as a student receives it: no answer key, no explanation. */
export interface StudentQuestion {
  paperQuestionId: string;
  position: number;
  type: 'SINGLE_CORRECT' | 'MULTI_CORRECT';
  body: string;
  imagePath: string | null;
  marks: number;
  negativeMarks: number;
  subject: { id: number; code: string; name: string };
  options: { id: string; body: string; imagePath: string | null }[];
}

export interface StudentResponseState {
  paperQuestionId: string;
  selectedOptionIds: string[];
  state: ResponseState;
  revision: number;
  timeSpentMs: number;
}

export type SessionStatusValue =
  'IN_PROGRESS' | 'SUBMITTED' | 'AUTO_SUBMITTED' | 'TERMINATED' | 'ABANDONED';

export interface SessionView {
  session: {
    id: string;
    examId: string;
    examName: string;
    status: SessionStatusValue;
    startedAt: string;
    attemptNo: number;
    durationMinutes: number;
    totalMarks: number;
    allowBackNavigation: boolean;
  } & SessionClock;
  /** Empty once the session is no longer in progress. */
  questions: StudentQuestion[];
  responses: StudentResponseState[];
}

export interface SessionSummary {
  status: SessionStatusValue;
  submittedAt: string | null;
  total: number;
  answered: number;
  notAnswered: number;
  marked: number;
  notVisited: number;
  /** Present only once results are released to this student. */
  result?: {
    marksObtained: number;
    maxMarks: number;
    percentage: number;
    passed: boolean;
    /** Present once the exam has closed and standings are final. */
    rank?: number | null;
    percentile?: number | null;
  };
}
