import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { EXAM_TYPES, RESULT_VISIBILITIES, createExamSchema } from '@exam/shared';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  SelectField,
  TextField,
} from '../../components/ui';
import { ApiError } from '../../lib/api';
import { exams, type ExamDetail } from '../../lib/endpoints';
import { hasPermission, useSession } from '../auth/useAuth';
import { BlueprintBuilder, blankRule, rulesToPayload, type RuleDraft } from './BlueprintBuilder';
import { titleCase, useExamBase } from './ExamsPage';

interface FormState {
  name: string;
  description: string;
  type: string;
  instructions: string;
  durationMinutes: string;
  windowStart: string;
  windowEnd: string;
  maxAttempts: string;
  passMarks: string;
  defaultMarks: string;
  defaultNegativeMarks: string;
  multiCorrectPolicy: string;
  randomizeQuestions: boolean;
  randomizeOptions: boolean;
  allowBackNavigation: boolean;
  resultVisibility: string;
  showCorrectAnswers: boolean;
  showLeaderboard: boolean;
  requireSeb: boolean;
  rules: RuleDraft[];
}

/** <input type=datetime-local> wants local time without a zone. */
const toLocalInput = (iso: string): string => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const inOneHour = (extraHours = 0): string =>
  toLocalInput(new Date(Date.now() + (1 + extraHours) * 3_600_000).toISOString());

const blank = (): FormState => ({
  name: '',
  description: '',
  type: 'FULL_LENGTH',
  instructions: '',
  durationMinutes: '180',
  windowStart: inOneHour(),
  windowEnd: inOneHour(4),
  maxAttempts: '1',
  passMarks: '0',
  defaultMarks: '4',
  defaultNegativeMarks: '1',
  multiCorrectPolicy: 'ALL_OR_NOTHING',
  randomizeQuestions: true,
  randomizeOptions: true,
  allowBackNavigation: true,
  resultVisibility: 'MANUAL',
  showCorrectAnswers: false,
  showLeaderboard: false,
  requireSeb: true,
  rules: [blankRule()],
});

const fromExam = (e: ExamDetail): FormState => ({
  name: e.name,
  description: e.description ?? '',
  type: e.type,
  instructions: e.instructions ?? '',
  durationMinutes: String(e.durationMinutes),
  windowStart: toLocalInput(e.windowStart),
  windowEnd: toLocalInput(e.windowEnd),
  maxAttempts: String(e.maxAttempts),
  passMarks: String(Number(e.passMarks)),
  defaultMarks: String(Number(e.defaultMarks)),
  defaultNegativeMarks: String(Number(e.defaultNegativeMarks)),
  multiCorrectPolicy: e.multiCorrectPolicy,
  randomizeQuestions: e.randomizeQuestions,
  randomizeOptions: e.randomizeOptions,
  allowBackNavigation: e.allowBackNavigation,
  resultVisibility: e.resultVisibility,
  showCorrectAnswers: e.showCorrectAnswers,
  showLeaderboard: e.showLeaderboard,
  requireSeb: e.requireSeb,
  rules: e.blueprintRules.map((r) => ({
    subjectId: String(r.subjectId),
    chapterId: r.chapterId ? String(r.chapterId) : '',
    difficulty: r.difficulty ?? '',
    questionCount: String(r.questionCount),
    marksOverride: r.marksOverride ? String(Number(r.marksOverride)) : '',
    negativeOverride: r.negativeOverride === null ? '' : String(Number(r.negativeOverride)),
  })),
});

export function ExamEditorPage({
  examId,
  embedded = false,
}: {
  /** Set when hosted inside the exam hub; otherwise read from the route. */
  examId?: string;
  /** Inside the hub: no page header or step rail, the hub provides those. */
  embedded?: boolean;
} = {}) {
  const params = useParams<{ id: string }>();
  const id = examId ?? params.id;
  const base = useExamBase();
  const existing = useQuery({
    queryKey: ['exam', id],
    queryFn: () => exams.get(id!),
    enabled: Boolean(id),
  });

  if (id && existing.isLoading) return <EmptyState title="Loading exam…" />;
  if (id && !existing.data) return <EmptyState title="Exam not found" />;
  if (existing.data && existing.data.status !== 'DRAFT') {
    return (
      <EmptyState
        title="This exam is no longer a draft"
        hint="Only a draft can be edited here. Open the exam to see what can still change."
      />
    );
  }

  return (
    <EditorForm
      key={id ?? 'new'}
      examId={id}
      initial={existing.data ? fromExam(existing.data) : blank()}
      base={base}
      embedded={embedded}
    />
  );
}

function EditorForm({
  examId,
  initial,
  base,
  embedded,
}: {
  examId?: string;
  initial: FormState;
  base: string;
  embedded: boolean;
}) {
  const { user } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(initial);
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const canSeb = hasPermission(user, 'exam.seb_config');
  const rules = rulesToPayload(form.rules);

  const toBody = () => ({
    name: form.name,
    description: form.description || null,
    type: form.type,
    instructions: form.instructions || null,
    durationMinutes: form.durationMinutes,
    windowStart: form.windowStart ? new Date(form.windowStart).toISOString() : '',
    windowEnd: form.windowEnd ? new Date(form.windowEnd).toISOString() : '',
    maxAttempts: form.maxAttempts,
    passMarks: form.passMarks,
    defaultMarks: form.defaultMarks,
    defaultNegativeMarks: form.defaultNegativeMarks,
    multiCorrectPolicy: form.multiCorrectPolicy,
    randomizeQuestions: form.randomizeQuestions,
    randomizeOptions: form.randomizeOptions,
    allowBackNavigation: form.allowBackNavigation,
    resultVisibility: form.resultVisibility,
    showCorrectAnswers: form.showCorrectAnswers,
    showLeaderboard: form.showLeaderboard,
    // Sent only by someone allowed to change it; the server refuses it otherwise.
    ...(canSeb ? { requireSeb: form.requireSeb } : {}),
    rules: rules ?? [],
  });

  const parsed = createExamSchema.safeParse(toBody());
  const issue = (path: string) =>
    submitted && !parsed.success
      ? parsed.error.issues.find((i) => i.path[0] === path)?.message
      : undefined;

  const save = useMutation({
    mutationFn: async () => {
      const { rules: ruleBody, ...fields } = toBody();
      if (!examId) return exams.create({ ...fields, rules: ruleBody });
      await exams.update(examId, fields);
      return exams.setBlueprint(examId, ruleBody);
    },
    onSuccess: (exam) => {
      void queryClient.invalidateQueries({ queryKey: ['exams'] });
      void queryClient.invalidateQueries({ queryKey: ['exam', exam.id] });
      navigate(`${base}/${exam.id}/overview`);
    },
  });

  const saveError =
    save.error instanceof ApiError ? save.error.message : save.error ? 'Could not save.' : null;
  const submit = () => {
    setSubmitted(true);
    if (parsed.success) save.mutate();
  };

  return (
    <>
      {embedded ? null : (
        <PageHeader
          title={examId ? 'Edit draft exam' : 'New exam'}
          description="Define the exam, then build its paper from the question bank."
        />
      )}

      <div className={embedded ? '' : 'grid gap-8 lg:grid-cols-[200px_minmax(0,1fr)]'}>
        {embedded ? null : <StepRail />}
        <div className="flex flex-col gap-5">
          <Card className="scroll-mt-24" id="step-details">
            <CardHeader title="Details" />
            <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
              <TextField
                label="Name"
                required
                value={form.name}
                error={issue('name')}
                onChange={(e) => set('name', e.target.value)}
              />
              <SelectField
                label="Type"
                value={form.type}
                onChange={(e) => set('type', e.target.value)}
              >
                {EXAM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {titleCase(t.replace('_', ' '))}
                  </option>
                ))}
              </SelectField>
              <TextField
                label="Window opens"
                type="datetime-local"
                value={form.windowStart}
                error={issue('windowStart')}
                onChange={(e) => set('windowStart', e.target.value)}
              />
              <TextField
                label="Window closes"
                type="datetime-local"
                value={form.windowEnd}
                error={issue('windowEnd')}
                onChange={(e) => set('windowEnd', e.target.value)}
              />
              <TextField
                label="Duration (minutes)"
                inputMode="numeric"
                value={form.durationMinutes}
                error={issue('durationMinutes')}
                hint="Each student's clock starts when they begin, and never runs past the window."
                onChange={(e) => set('durationMinutes', e.target.value)}
              />
              <TextField
                label="Attempts allowed"
                inputMode="numeric"
                value={form.maxAttempts}
                error={issue('maxAttempts')}
                onChange={(e) => set('maxAttempts', e.target.value)}
              />
              <div className="sm:col-span-2">
                <label
                  htmlFor="exam-instructions"
                  className="text-ink mb-1.5 block text-sm font-medium"
                >
                  Instructions shown before the exam
                </label>
                <textarea
                  id="exam-instructions"
                  rows={4}
                  value={form.instructions}
                  onChange={(e) => set('instructions', e.target.value)}
                  className="rounded-control border-border bg-surface text-ink w-full border p-3 text-sm"
                />
              </div>
            </div>
          </Card>

          <Card className="scroll-mt-24" id="step-marking">
            <CardHeader title="Marking" />
            <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-4">
              <TextField
                label="Marks per question"
                inputMode="decimal"
                value={form.defaultMarks}
                error={issue('defaultMarks')}
                hint="Used by rules without their own marks"
                onChange={(e) => set('defaultMarks', e.target.value)}
              />
              <TextField
                label="Negative marks"
                inputMode="decimal"
                value={form.defaultNegativeMarks}
                error={issue('defaultNegativeMarks')}
                hint="Enter a positive number"
                onChange={(e) => set('defaultNegativeMarks', e.target.value)}
              />
              <TextField
                label="Pass marks"
                inputMode="decimal"
                value={form.passMarks}
                error={issue('passMarks')}
                onChange={(e) => set('passMarks', e.target.value)}
              />
              <SelectField
                label="Multiple-correct scoring"
                value={form.multiCorrectPolicy}
                onChange={(e) => set('multiCorrectPolicy', e.target.value)}
              >
                <option value="ALL_OR_NOTHING">All or nothing</option>
                <option value="PARTIAL_CREDIT">Partial credit</option>
              </SelectField>
            </div>
          </Card>

          <Card className="scroll-mt-24" id="step-paper">
            <CardHeader title="Paper blueprint" />
            <div className="p-5">
              <BlueprintBuilder
                rows={form.rules}
                onChange={(rows) => set('rules', rows)}
                defaultMarks={Number(form.defaultMarks) || 4}
              />
              {submitted && rules === null ? (
                <div className="mt-3">
                  <Alert tone="danger">Every rule needs a subject and a question count.</Alert>
                </div>
              ) : null}
            </div>
          </Card>

          <Card className="scroll-mt-24" id="step-behaviour">
            <CardHeader title="Behaviour and results" />
            <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
              <SelectField
                label="Result visibility"
                value={form.resultVisibility}
                onChange={(e) => set('resultVisibility', e.target.value)}
              >
                {RESULT_VISIBILITIES.map((v) => (
                  <option key={v} value={v}>
                    {titleCase(v.replace('_', ' '))}
                  </option>
                ))}
              </SelectField>
              <div className="flex flex-col gap-2 text-sm">
                {(
                  [
                    ['randomizeQuestions', 'Shuffle question order per student'],
                    ['randomizeOptions', 'Shuffle option order per student'],
                    ['allowBackNavigation', 'Allow going back to earlier questions'],
                    ['showCorrectAnswers', 'Show correct answers after results are released'],
                    [
                      'showLeaderboard',
                      'Let students see the leaderboard once the exam has closed',
                    ],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="text-ink flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={form[key]}
                      onChange={(e) => set(key, e.target.checked)}
                    />
                    {label}
                  </label>
                ))}
                {canSeb ? (
                  <label className="text-ink flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={form.requireSeb}
                      onChange={(e) => set('requireSeb', e.target.checked)}
                    />
                    Require Safe Exam Browser
                  </label>
                ) : null}
              </div>
            </div>
          </Card>

          {saveError ? <Alert tone="danger">{saveError}</Alert> : null}
          {submitted && !parsed.success && !saveError ? (
            <Alert tone="warning">Some fields need attention before this can be saved.</Alert>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => navigate(examId ? `${base}/${examId}/overview` : base)}
            >
              Cancel
            </Button>
            <Button variant="gradient" loading={save.isPending} onClick={submit}>
              {examId ? 'Save changes' : 'Create draft'}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

const STEPS = [
  { id: 'details', label: 'Details' },
  { id: 'marking', label: 'Marking' },
  { id: 'paper', label: 'Paper' },
  { id: 'behaviour', label: 'Behaviour & results' },
];

/** Jump links down the form; the form itself stays one page and one save. */
function StepRail() {
  return (
    <nav aria-label="Exam setup steps" className="hidden lg:block">
      <ol className="sticky top-24 flex flex-col gap-1">
        {STEPS.map((step, i) => (
          <li key={step.id}>
            <a
              href={`#step-${step.id}`}
              className="text-ink-muted hover:bg-surface hover:text-ink rounded-control flex items-center gap-3 px-3 py-2 text-sm font-medium transition-colors duration-150"
            >
              <span className="bg-brand-subtle text-brand inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold">
                {i + 1}
              </span>
              {step.label}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
