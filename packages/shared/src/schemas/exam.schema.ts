import { z } from 'zod';
import {
  ASSIGNMENT_TARGETS,
  DIFFICULTIES,
  EXAM_STATUSES,
  EXAM_TYPES,
  MULTI_CORRECT_POLICIES,
  RESULT_VISIBILITIES,
} from '../constants/exam.js';
import { paginationSchema } from './auth.schema.js';

const marks = z.coerce.number().min(0).max(1000);
const positiveMarks = z.coerce.number().positive().max(100);

export const blueprintRuleSchema = z.object({
  subjectId: z.coerce.number().int().positive(),
  chapterId: z.coerce.number().int().positive().nullish(),
  difficulty: z.enum(DIFFICULTIES).nullish(),
  questionCount: z.coerce.number().int().min(1, 'At least 1 question').max(500),
  marksOverride: positiveMarks.nullish(),
  negativeOverride: z.coerce.number().min(0).max(100).nullish(),
});
export type BlueprintRuleInput = z.infer<typeof blueprintRuleSchema>;

export const blueprintSchema = z.object({
  rules: z.array(blueprintRuleSchema).min(1, 'Add at least one rule').max(40),
});
export type BlueprintInput = z.infer<typeof blueprintSchema>;

const examFields = z.object({
  name: z.string().trim().min(3, 'At least 3 characters').max(160),
  description: z.string().trim().max(2000).nullish(),
  type: z.enum(EXAM_TYPES).default('FULL_LENGTH'),
  instructions: z.string().trim().max(10_000).nullish(),
  durationMinutes: z.coerce.number().int().min(1).max(600),
  windowStart: z.coerce.date(),
  windowEnd: z.coerce.date(),
  maxAttempts: z.coerce.number().int().min(1).max(10).default(1),
  passMarks: marks.default(0),
  defaultMarks: positiveMarks.default(4),
  defaultNegativeMarks: z.coerce.number().min(0).max(100).default(1),
  multiCorrectPolicy: z.enum(MULTI_CORRECT_POLICIES).default('ALL_OR_NOTHING'),
  randomizeQuestions: z.boolean().default(true),
  randomizeOptions: z.boolean().default(true),
  allowBackNavigation: z.boolean().default(true),
  resultVisibility: z.enum(RESULT_VISIBILITIES).default('MANUAL'),
  showCorrectAnswers: z.boolean().default(false),
  showLeaderboard: z.boolean().default(false),
  /** Admin only: requires the exam.seb_config permission to change. */
  requireSeb: z.boolean().optional(),
});

const windowOrder = (v: { windowStart?: Date; windowEnd?: Date }, ctx: z.RefinementCtx) => {
  if (v.windowStart && v.windowEnd && v.windowEnd <= v.windowStart) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['windowEnd'],
      message: 'The window must end after it starts.',
    });
  }
};

export const createExamSchema = examFields
  .extend({ rules: blueprintSchema.shape.rules })
  .superRefine(windowOrder);
export type CreateExamInput = z.infer<typeof createExamSchema>;

export const updateExamSchema = examFields.partial().superRefine(windowOrder);
export type UpdateExamInput = z.infer<typeof updateExamSchema>;

/** Fields an Admin may still change once an exam is published (audited). */
export const POST_PUBLISH_EDITABLE = [
  'name',
  'description',
  'instructions',
  'windowEnd',
  'resultVisibility',
  'showCorrectAnswers',
  'showLeaderboard',
] as const;

export const assignmentTargetSchema = z.object({
  type: z.enum(ASSIGNMENT_TARGETS),
  id: z.coerce.string().regex(/^\d{1,18}$/, 'Invalid id'),
});
export const assignmentsSchema = z.object({
  targets: z.array(assignmentTargetSchema).max(500),
});
export type AssignmentsInput = z.infer<typeof assignmentsSchema>;

export const cancelExamSchema = z.object({
  reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(500),
});
export type CancelExamInput = z.infer<typeof cancelExamSchema>;

/** Feedback for a returned submission, or the reason for a rejection. */
const decisionNote = z
  .string()
  .trim()
  .min(10, 'Write at least 10 characters so the author knows what to change')
  .max(2000);

export const returnExamSchema = z.object({ feedback: decisionNote });
export type ReturnExamInput = z.infer<typeof returnExamSchema>;

export const rejectExamSchema = z.object({ reason: decisionNote });
export type RejectExamInput = z.infer<typeof rejectExamSchema>;

/**
 * Publication policy. requireSecondAdmin: an exam an Admin prepared or submitted
 * must be published by a different Admin.
 */
export const publicationSettingsSchema = z.object({ requireSecondAdmin: z.boolean() }).strict();
export type PublicationSettings = z.infer<typeof publicationSettingsSchema>;

export const listExamsSchema = paginationSchema.extend({
  status: z.enum(EXAM_STATUSES).optional(),
});
export type ListExamsInput = z.infer<typeof listExamsSchema>;

export interface RuleCheck {
  index: number;
  requested: number;
  available: number;
  assigned: number;
  ok: boolean;
  message: string | null;
}

export interface BlueprintCheck {
  feasible: boolean;
  totalQuestions: number;
  totalMarks: number;
  rules: RuleCheck[];
}

// ── Safe Exam Browser ───────────────────────────────────────────────────────

const sebKey = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[0-9a-f]{64}$/, 'A key is 64 hexadecimal characters');

export const sebKeysSchema = z.object({
  /** From SEB's own tooling for the .seb file; null clears it. */
  configKey: sebKey.nullable(),
  browserExamKeys: z.array(sebKey).max(20),
});
export type SebKeysInput = z.infer<typeof sebKeysSchema>;

export const sebConfigRequestSchema = z.object({
  quitPassword: z.string().min(8, 'At least 8 characters').max(128),
});
export type SebConfigRequest = z.infer<typeof sebConfigRequestSchema>;
