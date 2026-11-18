import { z } from 'zod';

const name = z.string().trim().min(1, 'Name is required').max(120);

export const createClassSchema = z.object({
  name,
  academicYear: z
    .string()
    .trim()
    .regex(/^\d{4}(-\d{2,4})?$/, 'Use a form like 2026 or 2026-27'),
});
export type CreateClassInput = z.infer<typeof createClassSchema>;
export const updateClassSchema = createClassSchema.partial();
export type UpdateClassInput = z.infer<typeof updateClassSchema>;

export const createBatchSchema = z.object({
  classId: z.coerce.number().int().positive(),
  name,
});
export type CreateBatchInput = z.infer<typeof createBatchSchema>;
export const updateBatchSchema = z.object({ name });
export type UpdateBatchInput = z.infer<typeof updateBatchSchema>;

export const createSubjectSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .regex(/^[A-Za-z0-9_-]+$/, 'Letters, digits, hyphen and underscore only')
    .transform((v) => v.toUpperCase()),
  name,
  isActive: z.boolean().default(true),
});
export type CreateSubjectInput = z.infer<typeof createSubjectSchema>;
export const updateSubjectSchema = createSubjectSchema.partial();
export type UpdateSubjectInput = z.infer<typeof updateSubjectSchema>;

export const createChapterSchema = z.object({
  subjectId: z.coerce.number().int().positive(),
  name,
  sortOrder: z.coerce.number().int().min(0).default(0),
});
export type CreateChapterInput = z.infer<typeof createChapterSchema>;
export const updateChapterSchema = z.object({
  name: name.optional(),
  sortOrder: z.coerce.number().int().min(0).optional(),
});
export type UpdateChapterInput = z.infer<typeof updateChapterSchema>;

export const createTopicSchema = z.object({
  chapterId: z.coerce.number().int().positive(),
  name,
});
export type CreateTopicInput = z.infer<typeof createTopicSchema>;
export const updateTopicSchema = z.object({ name });
export type UpdateTopicInput = z.infer<typeof updateTopicSchema>;
