import { z } from 'zod';

export const EXPORT_KINDS = ['RESULTS', 'ANALYTICS', 'QUESTIONS'] as const;
export const EXPORT_FORMATS = ['PDF', 'XLSX', 'CSV'] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const createExportSchema = z.object({
  kind: z.enum(EXPORT_KINDS),
  format: z.enum(EXPORT_FORMATS),
  examId: z.coerce.string().regex(/^\d{1,18}$/, 'Invalid exam'),
});
export type CreateExportInput = z.infer<typeof createExportSchema>;

export interface ExportJobView {
  id: string;
  kind: ExportKind;
  format: ExportFormat;
  examId: string | null;
  examName: string | null;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  fileName: string | null;
  sizeBytes: number | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  expiresAt: string | null;
}
