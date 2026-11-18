import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ImportPreview } from '@exam/shared';
import { Alert, Button } from '../../../components/ui';
import { ApiError } from '../../../lib/api';
import { imports } from '../../../lib/endpoints';

/**
 * Two-step import: validate, then commit.
 *
 * The dry run is not optional. The server refuses to commit a file containing
 * any error at all, so this dialog exists to show the admin exactly what is
 * wrong before anything is written — a half-loaded roster is far harder to
 * repair than a rejected file.
 */
export function StudentImportDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [committed, setCommitted] = useState<ImportPreview | null>(null);

  const validate = useMutation({
    mutationFn: (f: File) => imports.students(f, false),
    onSuccess: setPreview,
  });

  const commit = useMutation({
    mutationFn: (f: File) => imports.students(f, true),
    onSuccess: (result) => {
      setCommitted(result);
      void queryClient.invalidateQueries({ queryKey: ['students'] });
    },
  });

  const error = validate.error ?? commit.error;
  const message = error instanceof ApiError ? error.message : error ? 'Upload failed.' : null;
  const canCommit = preview !== null && preview.errors.length === 0 && preview.validRows > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Import students"
        className="rounded-card bg-surface flex max-h-[85vh] w-full max-w-2xl flex-col"
      >
        <header className="border-border flex items-center justify-between border-b px-5 py-3.5">
          <h2 className="text-ink text-sm font-semibold">Import students from CSV</h2>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </header>

        <div className="flex-1 overflow-y-auto p-5">
          {committed ? (
            <Alert tone="success" title="Import complete">
              {committed.created} student{committed.created === 1 ? '' : 's'} created. Each one has
              a temporary password and must change it at first sign-in.
            </Alert>
          ) : (
            <>
              <p className="text-ink-muted mb-3 text-sm">
                Columns: fullName, rollNo, email, phone, className, batchName, admissionYear. Only
                fullName is required.{' '}
                <a className="text-brand underline" href="/api/v1/students/import/template">
                  Download the template
                </a>
                .
              </p>

              <input
                type="file"
                accept=".csv,text/csv"
                className="text-ink file:rounded-control file:bg-surface-sunken mb-4 block w-full text-sm file:mr-3 file:border-0 file:px-3 file:py-2 file:text-sm"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setPreview(null);
                }}
              />

              {message ? (
                <div className="mb-4">
                  <Alert tone="danger">{message}</Alert>
                </div>
              ) : null}

              {preview ? (
                <div className="flex flex-col gap-3">
                  <Alert tone={preview.errors.length > 0 ? 'warning' : 'success'}>
                    {preview.validRows} of {preview.totalRows} rows are valid.
                    {preview.errors.length > 0
                      ? ` ${preview.errors.length} problem${preview.errors.length === 1 ? '' : 's'} must be fixed before importing.`
                      : ' Ready to import.'}
                  </Alert>

                  {preview.errors.length > 0 ? (
                    <div className="rounded-control border-border max-h-64 overflow-y-auto border">
                      <table className="w-full text-sm">
                        <thead className="bg-surface-muted text-ink-muted text-left text-xs uppercase">
                          <tr>
                            <th className="px-3 py-2">Row</th>
                            <th className="px-3 py-2">Field</th>
                            <th className="px-3 py-2">Problem</th>
                          </tr>
                        </thead>
                        <tbody className="divide-border divide-y">
                          {preview.errors.map((err, i) => (
                            <tr key={`${err.row}-${err.field ?? i}`}>
                              <td className="px-3 py-2 tabular-nums">{err.row}</td>
                              <td className="text-ink-muted px-3 py-2">{err.field ?? '—'}</td>
                              <td className="px-3 py-2">{err.message}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>

        <footer className="border-border flex justify-end gap-2 border-t px-5 py-3.5">
          {committed ? (
            <Button onClick={onClose}>Done</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                disabled={!file}
                loading={validate.isPending}
                onClick={() => file && validate.mutate(file)}
              >
                Validate
              </Button>
              <Button
                disabled={!canCommit}
                loading={commit.isPending}
                onClick={() => file && commit.mutate(file)}
              >
                Import {preview ? `${preview.validRows} students` : ''}
              </Button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
