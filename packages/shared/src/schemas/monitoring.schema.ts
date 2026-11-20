import { z } from 'zod';
import { EVENT_SEVERITIES } from '../constants/exam.js';
import { paginationSchema } from './auth.schema.js';

const reason = z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(300);

export const forceSubmitSchema = z.object({ reason });
export const terminateSchema = z.object({ reason });
export type InvigilatorAction = z.infer<typeof forceSubmitSchema>;

export const extraTimeSchema = z.object({
  minutes: z.coerce
    .number()
    .int()
    .min(1, 'At least 1 minute')
    .max(180, 'At most 180 minutes at a time'),
  reason,
});
export type ExtraTimeInput = z.infer<typeof extraTimeSchema>;

export const broadcastSchema = z.object({
  text: z.string().trim().min(1, 'Write a message').max(300),
});
export type BroadcastInput = z.infer<typeof broadcastSchema>;

export const REVIEW_OUTCOMES = ['DISMISSED', 'NOTED', 'ESCALATED'] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

export const reviewEventSchema = z.object({
  outcome: z.enum(REVIEW_OUTCOMES),
  note: z.string().trim().max(500).default(''),
});
export type ReviewEventInput = z.infer<typeof reviewEventSchema>;

export const listEventsSchema = paginationSchema.extend({
  examId: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  severity: z.enum(EVENT_SEVERITIES).optional(),
  type: z.string().max(40).optional(),
  reviewed: z.enum(['true', 'false']).optional(),
});
export type ListEventsInput = z.infer<typeof listEventsSchema>;

export const rosterQuerySchema = z.object({
  batchId: z.coerce.number().int().positive().optional(),
  classId: z.coerce.number().int().positive().optional(),
  status: z.string().max(20).optional(),
  q: z.string().trim().max(100).optional(),
});
export type RosterQuery = z.infer<typeof rosterQuerySchema>;

/** Server-detected evidence is trustworthy; the rest is reported by a browser the student controls. */
export const SERVER_EVENT_TYPES = [
  'SEB_MISSING',
  'SEB_KEY_MISMATCH',
  'DUPLICATE_LOGIN',
  'ROLE_MISMATCH_LOGIN',
  'NETWORK_DISCONNECT',
  'NETWORK_RECONNECT',
] as const;

export const eventSource = (type: string): 'SERVER' | 'CLIENT' =>
  (SERVER_EVENT_TYPES as readonly string[]).includes(type) ? 'SERVER' : 'CLIENT';

export type RosterStatus =
  | 'NOT_STARTED'
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'SUBMITTED'
  | 'AUTO_SUBMITTED'
  | 'TERMINATED'
  | 'ABANDONED';

export interface RosterRow {
  studentId: string;
  studentCode: string;
  name: string;
  batch: string | null;
  sessionId: string | null;
  attemptNo: number | null;
  status: RosterStatus;
  total: number;
  answered: number;
  marked: number;
  visited: number;
  lastHeartbeatAt: string | null;
  securityEvents: number;
  ip: string | null;
  startedAt: string | null;
  endsAt: string | null;
  sebVerified: boolean;
}

export interface RosterSummary {
  total: number;
  notStarted: number;
  connected: number;
  disconnected: number;
  finished: number;
}
