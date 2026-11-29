import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  UsersRound,
  CornerUpLeft,
  History,
  Lock,
  Ban,
  FileCheck2,
  BarChart3,
  CalendarDays,
  Check,
  Clock,
  Eye,
  LayoutGrid,
  ListChecks,
  Pencil,
  Send,
  Settings2,
  ShieldCheck,
  Trash2,
  Trophy,
  Users,
  XCircle,
} from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  DialogFrame,
  EmptyState,
  Skeleton,
  StatusPill,
  TabPanel,
  Table,
  Tabs,
  Td,
  TextField,
  TextareaField,
  Th,
  toast,
} from '../../../components/ui';
import { RichText } from '../../../components/RichText';
import { ApiError } from '../../../lib/api';
import {
  academics,
  exams,
  questionImageUrl,
  students,
  type ExamDetail,
  type ExamPreview,
  type ExamSubmissionRow,
  type SubmissionOutcomeValue,
  type ExamStatusValue,
} from '../../../lib/endpoints';
import { hasPermission, useSession } from '../../auth/useAuth';
import { PUBLICATION_SETTINGS_KEY } from '../PublicationPolicyCard';
import { BlueprintBuilder, type RuleDraft } from '../BlueprintBuilder';
import { SebPanel } from '../SebPanel';
import { formatWindow, titleCase, useExamBase } from '../ExamsPage';
import { ExamEditorPage } from '../ExamEditorPage';
import { ExamMonitorPage } from '../../monitoring/ExamMonitorPage';
import { ExamResultsPage } from '../../results/ExamResultsPage';
import { ExamAnalyticsPage } from '../../analytics/ExamAnalyticsPage';
import { HUB_TAB_LABEL, isHubTab, visibleHubTabs, type HubTab } from './hubTabs';

const asDrafts = (e: ExamDetail): RuleDraft[] =>
  e.blueprintRules.map((r) => ({
    subjectId: String(r.subjectId),
    chapterId: r.chapterId ? String(r.chapterId) : '',
    difficulty: r.difficulty ?? '',
    questionCount: String(r.questionCount),
    marksOverride: r.marksOverride ? String(Number(r.marksOverride)) : '',
    negativeOverride: r.negativeOverride === null ? '' : String(Number(r.negativeOverride)),
  }));

const errorText = (err: unknown): string | null =>
  err instanceof ApiError ? err.message : err ? 'Something went wrong.' : null;

export function ExamHubPage() {
  const { id, tab } = useParams<{ id: string; tab: string }>();
  const { user } = useSession();
  const base = useExamBase();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const can = (code: string) => hasPermission(user, code);

  const [previewing, setPreviewing] = useState<ExamPreview | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [deciding, setDeciding] = useState<'return' | 'reject' | null>(null);

  const exam = useQuery({ queryKey: ['exam', id], queryFn: () => exams.get(id!) });
  const history = useQuery({
    queryKey: ['exam-submissions', id],
    queryFn: () => exams.submissions(id!),
  });
  // Only publishers need the second-admin rule, and only they may read it.
  const policy = useQuery({
    queryKey: PUBLICATION_SETTINGS_KEY,
    queryFn: exams.publicationSettings,
    enabled: user?.role === 'ADMIN' && can('exam.publish'),
    staleTime: 30_000,
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['exam', id] });
    void queryClient.invalidateQueries({ queryKey: ['exam-submissions', id] });
    void queryClient.invalidateQueries({ queryKey: ['exams'] });
    void queryClient.invalidateQueries({ queryKey: ['eligible', id] });
  };

  const preview = useMutation({ mutationFn: () => exams.preview(id!), onSuccess: setPreviewing });
  // A stale submission is sent back to draft by the server, so refresh either way.
  const publish = useMutation({
    mutationFn: () => exams.publish(id!),
    onSuccess: () => {
      refresh();
      toast.success('Exam published');
    },
    onError: refresh,
  });
  const submit = useMutation({
    mutationFn: () => exams.submit(id!),
    onSuccess: () => {
      refresh();
      toast.success('Submitted for publication');
    },
  });
  const remove = useMutation({
    mutationFn: () => exams.remove(id!),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['exams'] });
      navigate(base);
    },
  });

  if (exam.isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-5 w-96" />
        <Skeleton className="mt-4 h-10 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (!exam.data)
    return (
      <EmptyState
        title="Exam not found"
        hint="It may have been deleted, or it is not yours to see."
      />
    );

  const e = exam.data;
  const tabs = visibleHubTabs(e, can);
  // Unknown or not-permitted tab: fall back, never a blank page. A finished
  // exam's monitor (e.g. an old bookmark) is best answered by its results.
  if (!isHubTab(tab) || !tabs.includes(tab)) {
    const fallback: HubTab = tab === 'monitor' && tabs.includes('results') ? 'results' : 'overview';
    return <Navigate to={`${base}/${e.id}/${fallback}`} replace />;
  }

  const isDraft = e.status === 'DRAFT';
  const ready = e.status === 'READY_FOR_PUBLICATION';
  const isAdmin = user?.role === 'ADMIN';
  const open = e.status === 'DRAFT' || e.status === 'PUBLISHED';
  const versions = history.data ?? [];
  const latest = versions[0];
  // Server-enforced too; here it only decides which buttons make sense.
  const secondNeeded =
    isAdmin &&
    (policy.data?.requireSecondAdmin ?? false) &&
    (e.createdById === user?.id || (ready && latest?.submittedBy?.id === user?.id));
  const stale =
    publish.error instanceof ApiError && publish.error.code === 'SUBMISSION_STALE'
      ? ((publish.error.details?.changed as string[] | undefined) ?? [])
      : null;
  const problems =
    publish.error instanceof ApiError
      ? (publish.error.details?.problems as string[] | undefined)
      : undefined;
  const hubUrl = (t: HubTab) => `${base}/${e.id}/${t}`;

  return (
    <>
      <header className="mb-2">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="mb-2 flex items-center gap-2">
              <StatusPill status={e.status} />
              <span className="text-ink-subtle text-xs font-medium">
                {titleCase(e.type.replace('_', ' '))}
              </span>
            </div>
            <h1 className="text-ink text-2xl font-extrabold tracking-tight sm:text-3xl">
              {e.name}
            </h1>
            <p className="text-ink-muted mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-4 w-4" />
                {formatWindow(e.windowStart, e.windowEnd)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-4 w-4" />
                {e.durationMinutes} min
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ListChecks className="h-4 w-4" />
                {e.totalQuestions} questions · {Number(e.totalMarks)} marks
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-4 w-4" />
                {e._count.eligibleStudents} students
              </span>
            </p>
            {e.description ? (
              <p className="text-ink-subtle mt-2 max-w-2xl text-sm">{e.description}</p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {e.status === 'LIVE' && tabs.includes('monitor') ? (
              <Link
                to={hubUrl('monitor')}
                className="bg-brand-gradient rounded-control inline-flex h-10 items-center gap-2 px-4 text-sm font-medium text-white shadow-sm hover:brightness-110"
              >
                <Activity className="h-4 w-4" />
                Open monitor
              </Link>
            ) : null}
            {isDraft && can('exam.edit') ? (
              <Link to={hubUrl('settings')}>
                <Button variant="secondary" icon={<Pencil className="h-4 w-4" />}>
                  Edit
                </Button>
              </Link>
            ) : null}
            <Button
              variant="secondary"
              icon={<Eye className="h-4 w-4" />}
              loading={preview.isPending}
              onClick={() => preview.mutate()}
            >
              Preview paper
            </Button>
            {isDraft && (!isAdmin || secondNeeded) && can('exam.edit') ? (
              <Button
                variant="gradient"
                icon={<FileCheck2 className="h-4 w-4" />}
                loading={submit.isPending}
                onClick={() => {
                  if (
                    window.confirm(
                      'Submit this exam for publication? It will be locked until an Admin publishes it or returns it to you.',
                    )
                  ) {
                    submit.mutate();
                  }
                }}
              >
                Submit for publication
              </Button>
            ) : null}
            {isAdmin && ready && can('exam.publish') ? (
              <>
                <Button
                  variant="secondary"
                  icon={<CornerUpLeft className="h-4 w-4" />}
                  onClick={() => setDeciding('return')}
                >
                  Return for changes
                </Button>
                <Button
                  variant="ghost"
                  icon={<Ban className="h-4 w-4" />}
                  onClick={() => setDeciding('reject')}
                >
                  Reject
                </Button>
              </>
            ) : null}
            {isAdmin && (isDraft || ready) && !secondNeeded && can('exam.publish') ? (
              <Button
                variant="gradient"
                icon={<Send className="h-4 w-4" />}
                loading={publish.isPending}
                onClick={() => {
                  if (
                    window.confirm(
                      ready
                        ? `Publish version ${latest?.version ?? ''} exactly as submitted? Its blueprint, marking and roster will be locked.`
                        : 'Publish this exam? Its blueprint and marking will be locked.',
                    )
                  ) {
                    publish.mutate();
                  }
                }}
              >
                Publish
              </Button>
            ) : null}
            {(open || ready) && isAdmin ? (
              <Button variant="danger" onClick={() => setCancelOpen(true)}>
                Cancel exam
              </Button>
            ) : null}
            {isDraft && user?.role === 'ADMIN' ? (
              <Button
                variant="ghost"
                icon={<Trash2 className="h-4 w-4" />}
                loading={remove.isPending}
                onClick={() => window.confirm('Delete this draft permanently?') && remove.mutate()}
              >
                Delete
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      <div className="mb-4 flex flex-col gap-3">
        {ready && !isAdmin ? (
          <Notice tone="info" icon={<Lock className="h-4 w-4" />} label="Awaiting review">
            Awaiting admin review. This exam is locked until an Admin publishes it or returns it to
            you.
          </Notice>
        ) : null}
        {ready && secondNeeded ? (
          <Notice
            tone="info"
            icon={<UsersRound className="h-4 w-4" />}
            label="Second approval needed"
          >
            You prepared or submitted this exam, so a different administrator must publish it.
          </Notice>
        ) : null}
        {ready && isAdmin && latest ? (
          <Notice tone="warning" icon={<FileCheck2 className="h-4 w-4" />} label="Submitted">
            Version {latest.version} submitted by {latest.submittedBy?.fullName ?? 'a former user'}{' '}
            on {new Date(latest.submittedAt).toLocaleString()}. Publishing uses exactly this
            version.
          </Notice>
        ) : null}
        {isDraft && latest?.outcome === 'RETURNED' ? (
          <Notice
            tone="warning"
            icon={<CornerUpLeft className="h-4 w-4" />}
            label="Returned for changes"
          >
            <span className="font-semibold">
              Returned by {latest.decidedBy?.fullName ?? 'an Admin'}:
            </span>{' '}
            <span>{latest.decisionNote}</span>
          </Notice>
        ) : null}
        {isDraft && latest?.outcome === 'INVALIDATED' && !stale ? (
          <Notice
            tone="warning"
            icon={<History className="h-4 w-4" />}
            label="Submission invalidated"
          >
            {latest.decisionNote}
          </Notice>
        ) : null}
        {e.status === 'REJECTED' ? (
          <Notice tone="danger" icon={<Ban className="h-4 w-4" />} label="Rejected">
            <span className="font-semibold">
              Rejected by {latest?.decidedBy?.fullName ?? 'an Admin'}:
            </span>{' '}
            <span>{latest?.decisionNote}</span>
          </Notice>
        ) : null}
        {stale ? (
          <Alert tone="warning" title="Not published: the exam changed after it was submitted">
            Changed: {stale.join(', ')}. It is back in draft and must be resubmitted.
          </Alert>
        ) : null}
        {errorText(submit.error) ? <Alert tone="danger">{errorText(submit.error)}</Alert> : null}
        {e.status === 'CANCELLED' ? (
          <Alert tone="danger" title="This exam was cancelled">
            {e.cancelReason}
          </Alert>
        ) : null}
        {publish.error && !stale ? (
          <Alert tone="danger" title={errorText(publish.error) ?? undefined}>
            {problems && problems.length > 1 ? (
              <ul className="mt-1 list-disc pl-5">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            ) : null}
          </Alert>
        ) : null}
        {errorText(preview.error) ? <Alert tone="danger">{errorText(preview.error)}</Alert> : null}
        {errorText(remove.error) ? <Alert tone="danger">{errorText(remove.error)}</Alert> : null}
      </div>

      <Tabs
        value={tab}
        onValueChange={(t) => navigate(hubUrl(t as HubTab))}
        items={tabs.map((t) => ({
          value: t,
          label: HUB_TAB_LABEL[t],
          icon: TAB_ICON[t],
          badge:
            t === 'monitor' && e.status === 'LIVE' ? (
              <span className="live-dot" aria-hidden="true" />
            ) : undefined,
        }))}
      >
        <TabPanel value={tab}>
          {tab === 'overview' ? (
            <OverviewTab
              exam={e}
              canAssign={can('exam.assign') && open}
              onSaved={refresh}
              versions={versions}
            />
          ) : tab === 'questions' ? (
            <Card>
              <CardHeader
                title="Paper blueprint"
                description="How the paper is drawn from the question bank."
                action={open ? <RecheckButton id={e.id} /> : undefined}
              />
              <div className="p-5">
                <BlueprintBuilder
                  rows={asDrafts(e)}
                  onChange={() => undefined}
                  defaultMarks={Number(e.defaultMarks)}
                  readOnly
                />
              </div>
            </Card>
          ) : tab === 'settings' ? (
            <ExamEditorPage examId={e.id} embedded />
          ) : tab === 'seb' ? (
            <SebPanel examId={e.id} requireSeb={e.requireSeb} />
          ) : tab === 'monitor' ? (
            <ExamMonitorPage examId={e.id} embedded />
          ) : tab === 'results' ? (
            <ExamResultsPage examId={e.id} embedded />
          ) : (
            <ExamAnalyticsPage examId={e.id} embedded />
          )}
        </TabPanel>
      </Tabs>

      {previewing ? (
        <PreviewDialog preview={previewing} onClose={() => setPreviewing(null)} />
      ) : null}
      {deciding ? (
        <DecisionDialog
          kind={deciding}
          examId={e.id}
          version={latest?.version}
          onClose={() => setDeciding(null)}
          onDone={() => {
            setDeciding(null);
            refresh();
          }}
        />
      ) : null}
      {cancelOpen ? (
        <CancelDialog
          examId={e.id}
          onClose={() => setCancelOpen(false)}
          onDone={() => {
            setCancelOpen(false);
            refresh();
          }}
        />
      ) : null}
    </>
  );
}

const TAB_ICON: Record<HubTab, JSX.Element> = {
  overview: <LayoutGrid className="h-4 w-4" />,
  questions: <ListChecks className="h-4 w-4" />,
  settings: <Settings2 className="h-4 w-4" />,
  seb: <ShieldCheck className="h-4 w-4" />,
  monitor: <Activity className="h-4 w-4" />,
  results: <Trophy className="h-4 w-4" />,
  analytics: <BarChart3 className="h-4 w-4" />,
};

const LIFECYCLE: { status: ExamStatusValue; label: string }[] = [
  { status: 'DRAFT', label: 'Draft' },
  { status: 'PUBLISHED', label: 'Published' },
  { status: 'LIVE', label: 'Live' },
  { status: 'CLOSED', label: 'Closed' },
];

function Lifecycle({ status }: { status: ExamStatusValue }) {
  if (status === 'CANCELLED') {
    return (
      <p className="text-danger inline-flex items-center gap-2 text-sm font-semibold">
        <XCircle className="h-4 w-4" /> Cancelled — this exam will not run.
      </p>
    );
  }
  const at = LIFECYCLE.findIndex((s) => s.status === status);
  return (
    <ol className="flex items-center gap-2" aria-label="Exam lifecycle">
      {LIFECYCLE.map((step, i) => {
        const done = i < at;
        const current = i === at;
        return (
          <li key={step.status} className="flex flex-1 items-center gap-2">
            <span
              aria-current={current ? 'step' : undefined}
              className={
                current
                  ? 'bg-brand-gradient inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white shadow'
                  : done
                    ? 'bg-brand-subtle text-brand inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full'
                    : 'bg-surface-sunken text-ink-subtle inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold'
              }
            >
              {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
            </span>
            <span
              className={
                current
                  ? 'text-ink text-sm font-semibold'
                  : 'text-ink-muted hidden text-sm sm:inline'
              }
            >
              {step.label}
            </span>
            {i < LIFECYCLE.length - 1 ? (
              <span
                className={
                  done ? 'bg-brand h-0.5 flex-1 rounded' : 'bg-border h-0.5 flex-1 rounded'
                }
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function OverviewTab({
  exam: e,
  canAssign,
  onSaved,
  versions,
}: {
  exam: ExamDetail;
  canAssign: boolean;
  onSaved: () => void;
  versions: ExamSubmissionRow[];
}) {
  return (
    <div className="flex flex-col gap-5">
      <Card className="p-5">
        <Lifecycle status={e.status} />
      </Card>

      <Card>
        <CardHeader title="Summary" />
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 p-5 text-sm sm:grid-cols-4">
          {[
            ['Window', formatWindow(e.windowStart, e.windowEnd)],
            ['Duration', `${e.durationMinutes} minutes`],
            ['Questions', e.totalQuestions],
            ['Total marks', `${Number(e.totalMarks)} (pass ${Number(e.passMarks)})`],
            ['Marking', `+${Number(e.defaultMarks)} / −${Number(e.defaultNegativeMarks)}`],
            ['Attempts', e.maxAttempts],
            ['Results', titleCase(e.resultVisibility.replace('_', ' '))],
            ['Students', e._count.eligibleStudents],
          ].map(([k, v]) => (
            <div key={String(k)}>
              <dt className="text-ink-subtle text-xs font-semibold tracking-wide uppercase">{k}</dt>
              <dd className="text-ink mt-1 font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <AssignmentCard exam={e} canAssign={canAssign} onSaved={onSaved} />

      <SubmissionHistory versions={versions} />
    </div>
  );
}

function RecheckButton({ id }: { id: string }) {
  const [result, setResult] = useState<string | null>(null);
  const check = useMutation({
    mutationFn: () => exams.validate(id),
    onSuccess: (r) =>
      setResult(
        r.feasible
          ? 'The question bank can still build this paper.'
          : r.rules
              .map((x) => x.message)
              .filter(Boolean)
              .join(' '),
      ),
  });
  return (
    <div className="flex items-center gap-3">
      {result ? <span className="text-ink-muted text-xs">{result}</span> : null}
      <Button
        variant="secondary"
        size="sm"
        loading={check.isPending}
        onClick={() => check.mutate()}
      >
        Re-check question bank
      </Button>
    </div>
  );
}

function AssignmentCard({
  exam,
  canAssign,
  onSaved,
}: {
  exam: ExamDetail;
  canAssign: boolean;
  onSaved: () => void;
}) {
  const classes = useQuery({ queryKey: ['classes'], queryFn: academics.classes });
  const batches = useQuery({ queryKey: ['batches', 'all'], queryFn: () => academics.batches() });
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(exam.assignments.map((a) => `${a.targetType}:${a.targetId}`)),
  );
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const found = useQuery({
    queryKey: ['students', 'pick', search],
    queryFn: () => students.list({ q: search, limit: 6 }),
    enabled: search.trim().length >= 2 && canAssign,
  });
  const eligible = useQuery({
    queryKey: ['eligible', exam.id, page, exam.status],
    queryFn: () => exams.eligible(exam.id, page),
  });

  const save = useMutation({
    mutationFn: () =>
      exams.setAssignments(
        exam.id,
        [...selected].map((k) => {
          const [type, id] = k.split(':');
          return { type: type!, id: id! };
        }),
      ),
    onSuccess: onSaved,
  });

  const toggle = (key: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const individuals = [...selected].filter((k) => k.startsWith('STUDENT:'));
  const total = eligible.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / 50));

  return (
    <Card>
      <CardHeader
        title="Who can take this exam"
        action={
          canAssign ? (
            <Button size="sm" loading={save.isPending} onClick={() => save.mutate()}>
              Save assignment
            </Button>
          ) : undefined
        }
      />
      <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          {errorText(save.error) ? <Alert tone="danger">{errorText(save.error)}</Alert> : null}

          {renderClassPicker(classes.data, selected, toggle, canAssign)}

          <fieldset>
            <legend className="text-ink mb-2 text-sm font-medium">Batches</legend>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {batches.data?.map((b) => (
                <label key={b.id} className="text-ink flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    disabled={!canAssign}
                    checked={selected.has(`BATCH:${b.id}`)}
                    onChange={() => toggle(`BATCH:${b.id}`)}
                  />
                  {b.class.name} · {b.name}
                </label>
              ))}
              {batches.data?.length === 0 ? (
                <p className="text-ink-subtle text-sm">No batches yet.</p>
              ) : null}
            </div>
          </fieldset>

          {canAssign ? (
            <div className="flex flex-col gap-2">
              <TextField
                label="Add individual students"
                placeholder="Type a name or student ID"
                value={search}
                onChange={(ev) => setSearch(ev.target.value)}
              />
              {found.data?.data.map((s) => (
                <div key={s.id} className="text-ink flex items-center justify-between text-sm">
                  <span>
                    {s.user.fullName} <span className="text-ink-subtle">({s.studentCode})</span>
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={selected.has(`STUDENT:${s.id}`)}
                    onClick={() => toggle(`STUDENT:${s.id}`)}
                  >
                    {selected.has(`STUDENT:${s.id}`) ? 'Added' : 'Add'}
                  </Button>
                </div>
              ))}
            </div>
          ) : null}

          {individuals.length > 0 ? (
            <p className="text-ink-muted text-sm">
              {individuals.length} individual student{individuals.length === 1 ? '' : 's'} added.{' '}
              {canAssign ? (
                <button
                  className="text-brand underline"
                  onClick={() =>
                    setSelected((s) => new Set([...s].filter((k) => !k.startsWith('STUDENT:'))))
                  }
                >
                  Clear
                </button>
              ) : null}
            </p>
          ) : null}
        </div>

        <div>
          <p className="text-ink mb-2 text-sm font-medium">
            Eligible students ({total}){' '}
            {exam.status === 'DRAFT' ? (
              <span className="text-ink-subtle font-normal">— from the saved assignment</span>
            ) : (
              <span className="text-ink-subtle font-normal">— frozen at publish</span>
            )}
          </p>
          <div className="border-border rounded-control max-h-72 overflow-y-auto border">
            {total === 0 ? (
              <p className="text-ink-subtle p-4 text-sm">Nobody yet.</p>
            ) : (
              <Table
                head={
                  <tr>
                    <Th>ID</Th>
                    <Th>Name</Th>
                    <Th>Batch</Th>
                  </tr>
                }
              >
                {eligible.data!.data.map((s) => (
                  <tr key={s.id}>
                    <Td className="font-mono text-xs">{s.studentCode}</Td>
                    <Td>{s.user.fullName}</Td>
                    <Td>{s.batch?.name ?? '—'}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </div>
          {pages > 1 ? (
            <div className="text-ink-muted mt-2 flex items-center justify-between text-xs">
              <span>
                Page {page} of {pages}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page >= pages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

/** Whole-class checkboxes. Staff cannot assign classes, so the section is hidden for them by the server's 403. */
function renderClassPicker(
  classes: { id: number; name: string; academicYear: string }[] | undefined,
  selected: Set<string>,
  toggle: (key: string) => void,
  canAssign: boolean,
) {
  return (
    <fieldset>
      <legend className="text-ink mb-2 text-sm font-medium">Whole classes</legend>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {classes?.map((c) => (
          <label key={c.id} className="text-ink flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={!canAssign}
              checked={selected.has(`CLASS:${c.id}`)}
              onChange={() => toggle(`CLASS:${c.id}`)}
            />
            {c.name} <span className="text-ink-subtle">({c.academicYear})</span>
          </label>
        ))}
        {classes?.length === 0 ? <p className="text-ink-subtle text-sm">No classes yet.</p> : null}
      </div>
    </fieldset>
  );
}

function PreviewDialog({ preview, onClose }: { preview: ExamPreview; onClose: () => void }) {
  return (
    <DialogFrame
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      label="Paper preview"
      className="max-h-[90vh] max-w-3xl"
    >
      <header className="border-border flex items-center justify-between border-b px-5 py-3.5">
        <div>
          <h2 className="text-ink text-sm font-semibold">Sample paper</h2>
          <p className="text-ink-subtle text-xs">
            A throwaway draw: {preview.questions.length} questions, {preview.totalMarks} marks.
            Correct answers are highlighted for you only. Nothing was saved.
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </header>
      <ol className="flex-1 divide-y overflow-y-auto">
        {preview.questions.map((q) => (
          <li key={q.questionId} className="p-5">
            <p className="text-ink-subtle mb-2 text-xs">
              Q{q.position} · {q.subject.code} · +{q.marks} / −{q.negativeMarks}
            </p>
            <RichText text={q.body} />
            {q.imagePath ? (
              <img
                src={questionImageUrl(q.imagePath)}
                alt=""
                className="rounded-control border-border mt-3 max-h-48 border"
              />
            ) : null}
            <ol className="mt-3 flex flex-col gap-1.5">
              {q.options.map((o, i) => (
                <li
                  key={o.id}
                  className={`rounded-control flex gap-2 border px-3 py-1.5 ${o.isCorrect ? 'border-success bg-success-subtle' : 'border-border'}`}
                >
                  <span className="text-ink-muted text-sm">{String.fromCharCode(65 + i)}.</span>
                  <RichText text={o.body} />
                </li>
              ))}
            </ol>
          </li>
        ))}
      </ol>
    </DialogFrame>
  );
}

function CancelDialog({
  examId,
  onClose,
  onDone,
}: {
  examId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const cancel = useMutation({ mutationFn: () => exams.cancel(examId, reason), onSuccess: onDone });
  return (
    <DialogFrame
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      label="Cancel exam"
      className="max-w-md p-5"
    >
      <h2 className="text-ink mb-1 text-sm font-semibold">Cancel this exam?</h2>
      <p className="text-ink-muted mb-4 text-sm">
        Students will no longer be able to start it. This cannot be undone, and the reason is
        recorded.
      </p>
      <TextField
        label="Reason"
        required
        value={reason}
        onChange={(ev) => setReason(ev.target.value)}
      />
      {errorText(cancel.error) ? (
        <div className="mt-3">
          <Alert tone="danger">{errorText(cancel.error)}</Alert>
        </div>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Keep exam
        </Button>
        <Button
          variant="danger"
          loading={cancel.isPending}
          disabled={reason.trim().length < 5}
          onClick={() => cancel.mutate()}
        >
          Cancel exam
        </Button>
      </div>
    </DialogFrame>
  );
}

const NOTICE_TONE = {
  info: 'bg-info-subtle text-info',
  warning: 'bg-warning-subtle text-warning',
  danger: 'bg-danger-subtle text-danger',
} as const;

/** A labelled, non-interrupting status line (role=status, unlike Alert). */
function Notice({
  tone,
  icon,
  label,
  children,
}: {
  tone: keyof typeof NOTICE_TONE;
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      className={`rounded-card flex items-start gap-2.5 border border-current/10 px-4 py-3 text-sm ${NOTICE_TONE[tone]}`}
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const OUTCOME_LABEL: Record<SubmissionOutcomeValue, string> = {
  PENDING: 'Awaiting review',
  PUBLISHED: 'Published',
  RETURNED: 'Returned',
  REJECTED: 'Rejected',
  INVALIDATED: 'Invalidated',
};

/** Plain names for snapshot groups (apps/api/src/modules/exams/exam-snapshot.ts). */
const GROUP_LABEL: Record<string, string> = {
  content: 'content',
  marking: 'marking',
  schedule: 'schedule',
  blueprint: 'question blueprint',
  assignments: 'assignments',
  roster: 'students',
};

const OUTCOME_TONE: Record<
  SubmissionOutcomeValue,
  'warning' | 'success' | 'info' | 'danger' | 'neutral'
> = {
  PENDING: 'warning',
  PUBLISHED: 'success',
  RETURNED: 'info',
  REJECTED: 'danger',
  INVALIDATED: 'neutral',
};

function SubmissionHistory({ versions }: { versions: ExamSubmissionRow[] }) {
  return (
    <Card>
      <section aria-label="Submission history">
        <CardHeader
          title="Submission history"
          description="Every version handed to an Admin for publication."
          icon={<History className="h-4 w-4" />}
        />
        {versions.length === 0 ? (
          <p className="text-ink-subtle px-5 py-6 text-sm">Not submitted yet.</p>
        ) : (
          <ol className="divide-border divide-y">
            {versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-5 py-3.5">
                <span className="text-ink w-24 shrink-0 text-sm font-semibold">
                  Version {v.version}
                </span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="text-ink-muted">
                    Submitted by {v.submittedBy?.fullName ?? 'a former user'} ·{' '}
                    {new Date(v.submittedAt).toLocaleString()}
                  </p>
                  {v.decidedAt ? (
                    <p className="text-ink-subtle text-xs">
                      {OUTCOME_LABEL[v.outcome]} by {v.decidedBy?.fullName ?? 'the system'} ·{' '}
                      {new Date(v.decidedAt).toLocaleString()}
                    </p>
                  ) : null}
                  {v.changedFromPrevious ? (
                    <p className="text-ink-subtle text-xs">
                      {v.changedFromPrevious.length === 0
                        ? `Same as version ${v.version - 1}`
                        : `Changed from version ${v.version - 1}: ${v.changedFromPrevious
                            .map((g) => GROUP_LABEL[g] ?? g)
                            .join(', ')}`}
                    </p>
                  ) : null}
                  {v.decisionNote ? <p className="text-ink mt-1">{v.decisionNote}</p> : null}
                </div>
                <Badge tone={OUTCOME_TONE[v.outcome]}>{OUTCOME_LABEL[v.outcome]}</Badge>
              </li>
            ))}
          </ol>
        )}
      </section>
    </Card>
  );
}

const DECISION = {
  return: {
    title: 'Return for changes',
    field: 'Feedback for the author',
    hint: 'What must change before this can be published? At least 10 characters.',
    confirm: 'Return to author',
    variant: 'primary' as const,
  },
  reject: {
    title: 'Reject examination',
    field: 'Reason for rejection',
    hint: 'Rejection is final: the exam cannot be resubmitted. At least 10 characters.',
    confirm: 'Reject examination',
    variant: 'danger' as const,
  },
};

function DecisionDialog({
  kind,
  examId,
  version,
  onClose,
  onDone,
}: {
  kind: 'return' | 'reject';
  examId: string;
  version?: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [text, setText] = useState('');
  const copy = DECISION[kind];
  const run = useMutation({
    mutationFn: () =>
      kind === 'return'
        ? exams.returnForChanges(examId, text.trim())
        : exams.reject(examId, text.trim()),
    onSuccess: () => {
      toast.success(kind === 'return' ? 'Returned to the author' : 'Examination rejected');
      onDone();
    },
  });
  const ok = text.trim().length >= 10;

  return (
    <Dialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={copy.title}
      description={version ? `Version ${version}` : undefined}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={copy.variant}
            disabled={!ok}
            loading={run.isPending}
            onClick={() => run.mutate()}
          >
            {copy.confirm}
          </Button>
        </>
      }
    >
      <TextareaField
        label={copy.field}
        hint={copy.hint}
        value={text}
        maxLength={2000}
        onChange={(ev) => setText(ev.target.value)}
      />
      {errorText(run.error) ? (
        <div className="mt-3">
          <Alert tone="danger">{errorText(run.error)}</Alert>
        </div>
      ) : null}
    </Dialog>
  );
}
