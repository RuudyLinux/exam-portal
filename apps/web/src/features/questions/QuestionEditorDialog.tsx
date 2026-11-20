import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DIFFICULTIES,
  MAX_OPTIONS,
  MIN_OPTIONS,
  createQuestionSchema,
  optionProblems,
  type QuestionType,
} from '@exam/shared';
import { Alert, Button, SelectField, TextField } from '../../components/ui';
import { RichText } from '../../components/RichText';
import { ApiError } from '../../lib/api';
import {
  academics,
  curriculum,
  questionImageUrl,
  questions,
  type QuestionDetail,
} from '../../lib/endpoints';

interface FormState {
  subjectId: string;
  chapterId: string;
  topicId: string;
  type: QuestionType;
  difficulty: (typeof DIFFICULTIES)[number];
  body: string;
  explanation: string;
  marks: string;
  negativeMarks: string;
  imagePath: string | null;
  options: { body: string; isCorrect: boolean }[];
}

const blank = (subjectId = ''): FormState => ({
  subjectId,
  chapterId: '',
  topicId: '',
  type: 'SINGLE_CORRECT',
  difficulty: 'MEDIUM',
  body: '',
  explanation: '',
  marks: '4',
  negativeMarks: '1',
  imagePath: null,
  options: [
    // eslint-disable-next-line no-restricted-syntax -- authoring default for a staff form, not an answer-key read
    { body: '', isCorrect: true },
    { body: '', isCorrect: false },
    { body: '', isCorrect: false },
    { body: '', isCorrect: false },
  ],
});

const fromDetail = (q: QuestionDetail): FormState => ({
  subjectId: String(q.subjectId),
  chapterId: q.chapterId ? String(q.chapterId) : '',
  topicId: q.topicId ? String(q.topicId) : '',
  type: q.type,
  difficulty: q.difficulty,
  body: q.body,
  explanation: q.explanation ?? '',
  marks: String(Number(q.defaultMarks)),
  negativeMarks: String(Number(q.defaultNegativeMarks)),
  imagePath: q.imagePath,
  options: q.options.map((o) => ({ body: o.body, isCorrect: o.isCorrect })),
});

const toPayload = (f: FormState) => ({
  subjectId: f.subjectId,
  chapterId: f.chapterId || null,
  topicId: f.topicId || null,
  type: f.type,
  difficulty: f.difficulty,
  body: f.body,
  explanation: f.explanation || null,
  imagePath: f.imagePath,
  defaultMarks: f.marks,
  defaultNegativeMarks: f.negativeMarks,
  options: f.options,
});

/** Loads the question (when editing) and mounts the form once it is ready. */
export function QuestionEditorDialog({
  questionId,
  onClose,
}: {
  questionId?: string;
  onClose: () => void;
}) {
  const detail = useQuery({
    queryKey: ['question', questionId],
    queryFn: () => questions.get(questionId!),
    enabled: Boolean(questionId),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={questionId ? 'Edit question' : 'New question'}
        className="rounded-card bg-surface flex max-h-[92vh] w-full max-w-6xl flex-col"
      >
        {questionId && detail.isLoading ? (
          <div className="text-ink-muted p-8 text-sm">Loading question…</div>
        ) : questionId && !detail.data ? (
          <div className="p-8">
            <Alert tone="danger">That question could not be loaded.</Alert>
            <div className="mt-4">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
            </div>
          </div>
        ) : (
          <EditorForm
            questionId={questionId}
            initial={detail.data ? fromDetail(detail.data) : blank()}
            status={detail.data?.status}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
}

function EditorForm({
  questionId,
  initial,
  status,
  onClose,
}: {
  questionId?: string;
  initial: FormState;
  status?: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(initial);
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const subjects = useQuery({ queryKey: ['subjects'], queryFn: academics.subjects });
  const subjectId = Number(form.subjectId) || undefined;
  const chapters = useQuery({
    queryKey: ['chapters', subjectId],
    queryFn: () => curriculum.chapters(subjectId!),
    enabled: Boolean(subjectId),
  });
  const chapterId = Number(form.chapterId) || undefined;
  const topics = useQuery({
    queryKey: ['topics', chapterId],
    queryFn: () => curriculum.topics(chapterId!),
    enabled: Boolean(chapterId),
  });

  const validation = createQuestionSchema.safeParse(toPayload(form));
  const issues = validation.success ? [] : validation.error.issues;
  const fieldError = (path: string): string | undefined =>
    submitted ? issues.find((i) => i.path[0] === path)?.message : undefined;
  const optionErrors = optionProblems(form.type, form.options);

  const upload = useMutation({
    mutationFn: (file: File) => questions.uploadImage(file),
    onSuccess: ({ path }) => set('imagePath', path),
  });

  const save = useMutation({
    mutationFn: () =>
      questionId
        ? questions.update(questionId, toPayload(form))
        : questions.create(toPayload(form)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['questions'] });
      void queryClient.invalidateQueries({ queryKey: ['question-stats'] });
      void queryClient.invalidateQueries({ queryKey: ['question', questionId] });
      onClose();
    },
  });

  const setCorrect = (index: number, checked: boolean) =>
    setForm((f) => ({
      ...f,
      options: f.options.map((o, i) =>
        f.type === 'SINGLE_CORRECT'
          ? { ...o, isCorrect: i === index }
          : i === index
            ? { ...o, isCorrect: checked }
            : o,
      ),
    }));

  const setType = (type: QuestionType) =>
    setForm((f) => {
      if (type === 'MULTI_CORRECT') return { ...f, type };
      // Single-answer keeps only the first correct option, so the form never
      // sits in a state the server would refuse.
      const first = f.options.findIndex((o) => o.isCorrect);
      return {
        ...f,
        type,
        options: f.options.map((o, i) => ({ ...o, isCorrect: i === Math.max(first, 0) })),
      };
    });

  const saveError =
    save.error instanceof ApiError ? save.error.message : save.error ? 'Could not save.' : null;
  const uploadError =
    upload.error instanceof ApiError
      ? upload.error.message
      : upload.error
        ? 'Upload failed.'
        : null;

  const submit = () => {
    setSubmitted(true);
    if (validation.success) save.mutate();
  };

  return (
    <>
      <header className="border-border flex items-center justify-between border-b px-5 py-3.5">
        <h2 className="text-ink text-sm font-semibold">
          {questionId ? 'Edit question' : 'New question'}
          {status ? <span className="text-ink-subtle ml-2 font-normal">({status})</span> : null}
        </h2>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </header>

      <div className="grid flex-1 grid-cols-1 gap-6 overflow-y-auto p-5 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SelectField
              label="Subject"
              required
              value={form.subjectId}
              error={fieldError('subjectId')}
              onChange={(e) =>
                setForm((f) => ({ ...f, subjectId: e.target.value, chapterId: '', topicId: '' }))
              }
            >
              <option value="">Select…</option>
              {subjects.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Chapter"
              value={form.chapterId}
              disabled={!subjectId}
              onChange={(e) => setForm((f) => ({ ...f, chapterId: e.target.value, topicId: '' }))}
            >
              <option value="">None</option>
              {chapters.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Topic"
              value={form.topicId}
              disabled={!chapterId}
              onChange={(e) => set('topicId', e.target.value)}
            >
              <option value="">None</option>
              {topics.data?.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </SelectField>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <SelectField
              label="Type"
              value={form.type}
              onChange={(e) => setType(e.target.value as QuestionType)}
            >
              <option value="SINGLE_CORRECT">Single correct</option>
              <option value="MULTI_CORRECT">Multiple correct</option>
            </SelectField>
            <SelectField
              label="Difficulty"
              value={form.difficulty}
              onChange={(e) => set('difficulty', e.target.value as FormState['difficulty'])}
            >
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>
                  {d.charAt(0) + d.slice(1).toLowerCase()}
                </option>
              ))}
            </SelectField>
            <TextField
              label="Marks"
              inputMode="decimal"
              value={form.marks}
              error={fieldError('defaultMarks')}
              onChange={(e) => set('marks', e.target.value)}
            />
            <TextField
              label="Negative marks"
              inputMode="decimal"
              hint="Enter a positive number"
              value={form.negativeMarks}
              error={fieldError('defaultNegativeMarks')}
              onChange={(e) => set('negativeMarks', e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="q-body" className="text-ink text-sm font-medium">
              Question <span className="text-danger">*</span>
            </label>
            <textarea
              id="q-body"
              rows={6}
              value={form.body}
              onChange={(e) => set('body', e.target.value)}
              placeholder="Markdown supported. Use $x^2$ for inline and $$…$$ for display maths."
              className="rounded-control border-border bg-surface text-ink w-full border p-3 font-mono text-sm"
            />
            {fieldError('body') ? (
              <p role="alert" className="text-danger text-sm">
                {fieldError('body')}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-ink text-sm font-medium">Image (optional)</span>
            {form.imagePath ? (
              <div className="flex items-start gap-3">
                <img
                  src={questionImageUrl(form.imagePath)}
                  alt="Question figure"
                  className="rounded-control border-border max-h-32 border"
                />
                <Button variant="secondary" size="sm" onClick={() => set('imagePath', null)}>
                  Remove
                </Button>
              </div>
            ) : null}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              aria-label="Upload question image"
              className="text-ink file:rounded-control file:bg-surface-sunken block w-full text-sm file:mr-3 file:border-0 file:px-3 file:py-2 file:text-sm"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
                e.target.value = '';
              }}
            />
            {upload.isPending ? <p className="text-ink-muted text-sm">Uploading…</p> : null}
            {uploadError ? <Alert tone="danger">{uploadError}</Alert> : null}
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-ink mb-1 text-sm font-medium">
              Options{' '}
              <span className="text-ink-subtle font-normal">
                (mark{' '}
                {form.type === 'SINGLE_CORRECT' ? 'the one correct answer' : 'every correct answer'}
                )
              </span>
            </legend>
            {form.options.map((option, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type={form.type === 'SINGLE_CORRECT' ? 'radio' : 'checkbox'}
                  name="correct"
                  aria-label={`Option ${String.fromCharCode(65 + i)} is correct`}
                  checked={option.isCorrect}
                  onChange={(e) => setCorrect(i, e.target.checked)}
                />
                <span className="text-ink-muted w-5 text-sm">{String.fromCharCode(65 + i)}</span>
                <input
                  aria-label={`Option ${String.fromCharCode(65 + i)} text`}
                  value={option.body}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      options: f.options.map((o, j) =>
                        j === i ? { ...o, body: e.target.value } : o,
                      ),
                    }))
                  }
                  className="rounded-control border-border bg-surface text-ink h-10 flex-1 border px-3 text-sm"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove option ${String.fromCharCode(65 + i)}`}
                  disabled={form.options.length <= MIN_OPTIONS}
                  onClick={() =>
                    setForm((f) => ({ ...f, options: f.options.filter((_, j) => j !== i) }))
                  }
                >
                  ✕
                </Button>
              </div>
            ))}
            <div>
              <Button
                variant="secondary"
                size="sm"
                disabled={form.options.length >= MAX_OPTIONS}
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    options: [...f.options, { body: '', isCorrect: false }],
                  }))
                }
              >
                Add option
              </Button>
            </div>
            {optionErrors.length > 0 && (submitted || form.options.some((o) => o.body)) ? (
              <ul className="text-danger list-disc pl-5 text-sm" role="alert">
                {optionErrors.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            ) : null}
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="q-expl" className="text-ink text-sm font-medium">
              Explanation (optional)
            </label>
            <textarea
              id="q-expl"
              rows={3}
              value={form.explanation}
              onChange={(e) => set('explanation', e.target.value)}
              className="rounded-control border-border bg-surface text-ink w-full border p-3 font-mono text-sm"
            />
            <p className="text-ink-subtle text-sm">
              Shown to students only after results are released.
            </p>
          </div>
        </div>

        <aside aria-label="Preview" className="border-border rounded-card h-fit border p-4">
          <p className="text-ink-subtle mb-3 text-xs font-semibold tracking-wide uppercase">
            Preview — exactly as a student sees it
          </p>
          {form.body ? <RichText text={form.body} /> : <p className="text-ink-subtle text-sm">…</p>}
          {form.imagePath ? (
            <img
              src={questionImageUrl(form.imagePath)}
              alt=""
              className="rounded-control border-border mt-3 max-h-48 border"
            />
          ) : null}
          <ol className="mt-4 flex flex-col gap-2">
            {form.options.map((o, i) => (
              <li
                key={i}
                className={`rounded-control flex gap-2 border px-3 py-2 ${
                  o.isCorrect ? 'border-success bg-success-subtle' : 'border-border'
                }`}
              >
                <span className="text-ink-muted text-sm">{String.fromCharCode(65 + i)}.</span>
                <RichText text={o.body || '…'} />
              </li>
            ))}
          </ol>
          {form.explanation ? (
            <div className="border-border mt-4 border-t pt-3">
              <p className="text-ink-subtle mb-1 text-xs font-semibold uppercase">Explanation</p>
              <RichText text={form.explanation} />
            </div>
          ) : null}
        </aside>
      </div>

      <footer className="border-border flex items-center justify-between gap-2 border-t px-5 py-3.5">
        <div className="flex-1">{saveError ? <Alert tone="danger">{saveError}</Alert> : null}</div>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button loading={save.isPending} onClick={submit}>
          {questionId ? 'Save changes' : 'Create draft'}
        </Button>
      </footer>
    </>
  );
}
