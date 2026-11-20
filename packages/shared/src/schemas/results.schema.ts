import { z } from 'zod';
import { paginationSchema } from './auth.schema.js';

const reason = z.string().trim().min(10, 'Give a reason (at least 10 characters)').max(500);

export const adjustScoreSchema = z.object({
  /** The new final marks, not a delta: what the person sees is what gets stored. */
  marks: z.coerce.number().min(-10_000).max(10_000),
  reason,
});
export type AdjustScoreInput = z.infer<typeof adjustScoreSchema>;

export const reevaluateSchema = z.object({ reason });
export type ReevaluateInput = z.infer<typeof reevaluateSchema>;

export const keyOverrideSchema = z.object({
  questionId: z.string().regex(/^\d{1,18}$/, 'Invalid id'),
  correctOptionIds: z
    .array(z.string().regex(/^\d{1,18}$/, 'Invalid id'))
    .min(1, 'Choose at least one correct option')
    .max(8),
  reason,
});
export type KeyOverrideInput = z.infer<typeof keyOverrideSchema>;

export const listResultsSchema = paginationSchema.extend({
  batchId: z.coerce.number().int().positive().optional(),
  sort: z.enum(['rank', 'marks', 'name']).default('rank'),
});
export type ListResultsInput = z.infer<typeof listResultsSchema>;
