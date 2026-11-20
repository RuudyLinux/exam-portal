import { z } from 'zod';
import {
  DIFFICULTIES,
  QUESTION_STATUSES,
  QUESTION_TYPES,
  type QuestionType,
} from '../constants/exam.js';
import { paginationSchema } from './auth.schema.js';

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 8;

export interface OptionDraft {
  body: string;
  isCorrect: boolean;
}

/**
 * The integrity rule from docs/02: at least two options, exactly one correct for
 * SINGLE_CORRECT, at least one for MULTI_CORRECT. Shared so the editor, the API
 * and the bulk importer can never disagree about what a valid question is.
 *
 * Returns human-readable problems; an empty array means valid.
 */
export function optionProblems(type: QuestionType, options: readonly OptionDraft[]): string[] {
  const problems: string[] = [];
  if (options.length < MIN_OPTIONS) {
    problems.push(`A question needs at least ${MIN_OPTIONS} options.`);
  }
  if (options.length > MAX_OPTIONS) {
    problems.push(`A question can have at most ${MAX_OPTIONS} options.`);
  }

  const correct = options.filter((o) => o.isCorrect).length;
  if (type === 'SINGLE_CORRECT' && correct !== 1) {
    problems.push(`A single-correct question needs exactly 1 correct option (found ${correct}).`);
  }
  if (type === 'MULTI_CORRECT' && correct < 1) {
    problems.push('A multi-correct question needs at least 1 correct option.');
  }

  const seen = new Set<string>();
  for (const o of options) {
    const key = o.body.trim().toLowerCase();
    if (seen.has(key)) {
      problems.push('Two options have identical text.');
      break;
    }
    seen.add(key);
  }
  return problems;
}

/** Stored image names are content hashes produced by the server, never client paths. */
export const IMAGE_NAME_PATTERN = /^[a-f0-9]{32}\.webp$/;
const imageName = z.string().regex(IMAGE_NAME_PATTERN, 'Invalid image reference');

const optionSchema = z.object({
  imagePath: imageName.nullish(),
  body: z.string().trim().min(1, 'Option text is required').max(2000),
  isCorrect: z.boolean(),
});

const marks = z.coerce.number().positive('Must be greater than 0').max(100);
const negativeMarks = z.coerce
  .number()
  .min(0, 'Enter a positive number; it is subtracted')
  .max(100);

const questionFields = z.object({
  subjectId: z.coerce.number().int().positive(),
  chapterId: z.coerce.number().int().positive().nullish(),
  topicId: z.coerce.number().int().positive().nullish(),
  type: z.enum(QUESTION_TYPES).default('SINGLE_CORRECT'),
  difficulty: z.enum(DIFFICULTIES).default('MEDIUM'),
  imagePath: imageName.nullish(),
  body: z.string().trim().min(1, 'Question text is required').max(10_000),
  explanation: z.string().trim().max(10_000).nullish(),
  defaultMarks: marks.default(4),
  defaultNegativeMarks: negativeMarks.default(1),
  options: z.array(optionSchema),
});

function checkOptions(
  v: { type: QuestionType; options: OptionDraft[] },
  ctx: z.RefinementCtx,
): void {
  for (const message of optionProblems(v.type, v.options)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message });
  }
}

export const createQuestionSchema = questionFields.superRefine(checkOptions);
export type CreateQuestionInput = z.infer<typeof createQuestionSchema>;

/** A full replacement: the editor always submits the whole question. */
export const updateQuestionSchema = createQuestionSchema;
export type UpdateQuestionInput = CreateQuestionInput;

export const listQuestionsSchema = paginationSchema.extend({
  subjectId: z.coerce.number().int().positive().optional(),
  chapterId: z.coerce.number().int().positive().optional(),
  topicId: z.coerce.number().int().positive().optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  status: z.enum(QUESTION_STATUSES).optional(),
  type: z.enum(QUESTION_TYPES).optional(),
});
export type ListQuestionsInput = z.infer<typeof listQuestionsSchema>;
