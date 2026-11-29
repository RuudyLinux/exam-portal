import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  StatCard,
  Table,
  Td,
  TextField,
  Th,
} from '../../components/ui';
import { ApiError } from '../../lib/api';
import { results, type ExamResultsPayload, type ResultRow } from '../../lib/endpoints';
import { hasPermission, useSession } from '../auth/useAuth';
import { SessionResultDialog } from './SessionResultDialog';
import { ExportMenu } from '../analytics/ExportMenu';

const PAGE_SIZE = 50;
const errText = (e: unknown): string | null =>
  e instanceof ApiError ? e.message : e ? 'Something went wrong.' : null;

export function ExamResultsPage({
  examId: examIdProp,
  embedded = false,
}: { examId?: string; embedded?: boolean } = {}) {
  const params = useParams<{ examId: string }>();
  const examId = examIdProp ?? params.examId;
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<ResultRow | null>(null);
  const [reevaluating, setReevaluating] = useState(false);

  const data = useQuery({
    queryKey: ['results', examId, { search, page }],
    queryFn: () =>
      results.forExam(examId!, { q: search || undefined, page, limit: PAGE_SIZE, sort: 'rank' }),
  });

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['results', examId] });
  const release = useMutation({ mutationFn: () => results.release(examId!), onSuccess: refresh });
  const unrelease = useMutation({
    mutationFn: () => results.unrelease(examId!),
    onSuccess: refresh,
  });

  if (data.isLoading) return <EmptyState title="Loading results…" />;
  if (!data.data)
    return (
      <EmptyState title="Could not load results" hint="You may not have access to this exam." />
    );

  const { exam, stats } = data.data;
  const manual = exam.resultVisibility === 'MANUAL';
  const total = data.data.meta.total;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const maxBand = Math.max(1, ...stats.distribution);
  const isAdmin = user?.role === 'ADMIN';

  return (
    <>
      <PageHeader
        level={embedded ? 2 : 1}
        title={embedded ? 'Results' : exam.name}
        description="Results for the students you can see."
        action={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Badge tone={exam.released ? 'success' : 'warning'}>
              {exam.released ? 'Released to students' : 'Not released'}
            </Badge>
            {manual && hasPermission(user, 'result.release') ? (
              exam.released ? (
                <Button
                  variant="secondary"
                  loading={unrelease.isPending}
                  onClick={() => unrelease.mutate()}
                >
                  Unrelease
                </Button>
              ) : (
                <Button loading={release.isPending} onClick={() => release.mutate()}>
                  Release results
                </Button>
              )
            ) : null}
            {isAdmin ? (
              <Button variant="secondary" onClick={() => setReevaluating(true)}>
                Re-evaluate
              </Button>
            ) : null}
            <Link to={`${isAdmin ? '/admin' : '/staff'}/exams/${exam.id}/analytics`}>
              <Button variant="secondary">Analytics</Button>
            </Link>
          </div>
        }
      />

      <div className="flex flex-col gap-5">
        {errText(release.error) ? <Alert tone="danger">{errText(release.error)}</Alert> : null}
        {hasPermission(user, 'report.export') ? (
          <Card>
            <div className="p-5">
              <ExportMenu examId={exam.id} />
            </div>
          </Card>
        ) : null}
        {!manual ? (
          <Alert tone="info">
            Results are released by rule ({exam.resultVisibility.toLowerCase().replace('_', ' ')}).
            To control release by hand, set the exam&apos;s result visibility to Manual.
          </Alert>
        ) : null}

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <StatCard label="Students" value={stats.attempted} />
          <StatCard
            label="Passed"
            value={`${stats.passed} / ${stats.attempted}`}
            hint={`Pass mark ${exam.passMarks}`}
          />
          <StatCard label="Average" value={stats.average} hint={`of ${exam.totalMarks}`} />
          <StatCard label="Highest" value={stats.highest} />
          <StatCard label="Median" value={stats.median} hint={`Lowest ${stats.lowest}`} />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader title="Score distribution" />
            <div
              className="flex h-40 items-end gap-1.5 p-5"
              role="img"
              aria-label="Distribution of scores in ten bands"
            >
              {stats.distribution.map((n, i) => (
                <div key={i} className="flex flex-1 flex-col items-center justify-end gap-1">
                  <span className="text-ink-muted text-xs tabular-nums">{n || ''}</span>
                  <div
                    className="bg-brand w-full rounded-t"
                    style={{ height: `${(n / maxBand) * 100}%`, minHeight: n ? 4 : 0 }}
                  />
                  <span className="text-ink-subtle text-[10px]">{i * 10}</span>
                </div>
              ))}
            </div>
            <p className="text-ink-subtle px-5 pb-4 text-xs">
              Percentage bands; the lowest band includes negative scores.
            </p>
          </Card>

          <Card>
            <CardHeader title="Average by subject" />
            <ul className="flex flex-col gap-3 p-5 text-sm">
              {stats.subjects.map((s) => (
                <li key={s.subjectId}>
                  <div className="flex justify-between">
                    <span className="text-ink">{s.name}</span>
                    <span className="text-ink-muted tabular-nums">
                      {s.averageMarks} / {s.maxMarks}
                    </span>
                  </div>
                  <div className="bg-surface-sunken mt-1 h-2 rounded">
                    <div
                      className="bg-brand h-2 rounded"
                      style={{
                        width: `${Math.max(0, Math.min(100, s.maxMarks ? (s.averageMarks / s.maxMarks) * 100 : 0))}%`,
                      }}
                    />
                  </div>
                </li>
              ))}
              {stats.subjects.length === 0 ? (
                <li className="text-ink-subtle">No results yet.</li>
              ) : null}
            </ul>
          </Card>
        </div>

        {isAdmin ? <KeyCorrections examId={exam.id} onChanged={refresh} /> : null}

        <div className="max-w-xs">
          <TextField
            label="Search"
            placeholder="Name or student ID"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>

        <Card>
          {total === 0 ? (
            <EmptyState title="No results" hint="Nobody has submitted yet." />
          ) : (
            <Table
              head={
                <tr>
                  <Th>Rank</Th>
                  <Th>Student</Th>
                  <Th>Batch</Th>
                  <Th>Marks</Th>
                  <Th>%</Th>
                  <Th>Result</Th>
                </tr>
              }
            >
              {data.data.data.map((r) => (
                <tr
                  key={r.id}
                  className="hover:bg-surface-muted cursor-pointer"
                  onClick={() => setOpen(r)}
                >
                  <Td className="tabular-nums">{r.rank ?? '—'}</Td>
                  <Td>
                    <button className="text-brand text-left underline" onClick={() => setOpen(r)}>
                      {r.student.user.fullName}
                    </button>
                    <span className="text-ink-subtle block font-mono text-xs">
                      {r.student.studentCode}
                    </span>
                  </Td>
                  <Td>{r.student.batch?.name ?? '—'}</Td>
                  <Td className="tabular-nums">
                    {r.marksObtained} / {r.maxMarks}
                    {r.adjustmentMarks !== 0 ? (
                      <span className="ml-2">
                        <Badge tone="info">adjusted</Badge>
                      </span>
                    ) : null}
                  </Td>
                  <Td className="tabular-nums">{r.percentage}</Td>
                  <Td>
                    <Badge tone={r.passed ? 'success' : 'danger'}>
                      {r.passed ? 'Pass' : 'Fail'}
                    </Badge>
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        {pages > 1 ? (
          <div className="text-ink-muted flex items-center justify-between text-sm">
            <span>
              Page {page} of {pages} · {total} results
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

      {open ? (
        <SessionResultDialog
          row={open}
          canAdjust={isAdmin}
          onClose={() => setOpen(null)}
          onChanged={refresh}
        />
      ) : null}
      {reevaluating ? (
        <ReevaluateDialog
          examId={exam.id}
          onClose={() => setReevaluating(false)}
          onDone={refresh}
        />
      ) : null}
    </>
  );
}

function ReevaluateDialog({
  examId,
  onClose,
  onDone,
}: {
  examId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const run = useMutation({
    mutationFn: () => results.reevaluate(examId, reason),
    onSuccess: onDone,
  });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Re-evaluate exam"
        className="rounded-card bg-surface w-full max-w-md p-5"
      >
        <h2 className="text-ink mb-1 text-sm font-semibold">Re-evaluate every result?</h2>
        <p className="text-ink-muted mb-4 text-sm">
          Scores are recomputed from each student&apos;s paper using the current rules and any
          answer-key corrections. Manual adjustments are kept. Rankings are rebuilt.
        </p>
        {run.data ? (
          <Alert tone="success">
            Re-evaluated {run.data.evaluated} results; {run.data.changed} changed.
          </Alert>
        ) : (
          <TextField
            label="Reason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
        {errText(run.error) ? (
          <div className="mt-3">
            <Alert tone="danger">{errText(run.error)}</Alert>
          </div>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            {run.data ? 'Close' : 'Cancel'}
          </Button>
          {run.data ? null : (
            <Button
              loading={run.isPending}
              disabled={reason.trim().length < 10}
              onClick={() => run.mutate()}
            >
              Re-evaluate
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Answer-key corrections for this exam. They take effect on the next re-evaluation. */
function KeyCorrections({ examId, onChanged }: { examId: string; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const list = useQuery({
    queryKey: ['key-overrides', examId],
    queryFn: () => results.keyOverrides(examId),
  });
  const [form, setForm] = useState({ questionId: '', options: '', reason: '' });

  const save = useMutation({
    mutationFn: () =>
      results.setKeyOverride(examId, {
        questionId: form.questionId.trim(),
        correctOptionIds: form.options.split(/[,\s]+/).filter(Boolean),
        reason: form.reason,
      }),
    onSuccess: () => {
      setForm({ questionId: '', options: '', reason: '' });
      void queryClient.invalidateQueries({ queryKey: ['key-overrides', examId] });
      onChanged();
    },
  });
  const remove = useMutation({
    mutationFn: (questionId: string) => results.removeKeyOverride(examId, questionId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['key-overrides', examId] }),
  });

  return (
    <Card>
      <CardHeader title="Answer-key corrections" />
      <div className="flex flex-col gap-4 p-5">
        <p className="text-ink-muted text-sm">
          If a question&apos;s key was wrong, record the correct option ids here, then re-evaluate.
          Papers keep the key they were made with; this is an explicit, attributed override on top.
        </p>
        {list.data?.length ? (
          <ul className="divide-border divide-y text-sm">
            {list.data.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  Question {o.questionId} → option {o.correctOptionIds.join(', ')}
                  <span className="text-ink-subtle block text-xs">
                    {o.reason} — {o.createdBy}
                  </span>
                </span>
                <Button variant="ghost" size="sm" onClick={() => remove.mutate(o.questionId)}>
                  Withdraw
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <TextField
            label="Question id"
            value={form.questionId}
            onChange={(e) => setForm({ ...form, questionId: e.target.value })}
          />
          <TextField
            label="Correct option ids"
            hint="Comma separated"
            value={form.options}
            onChange={(e) => setForm({ ...form, options: e.target.value })}
          />
          <TextField
            label="Reason"
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
          />
        </div>
        {errText(save.error) ? <Alert tone="danger">{errText(save.error)}</Alert> : null}
        <div>
          <Button
            size="sm"
            loading={save.isPending}
            disabled={!form.questionId || !form.options || form.reason.trim().length < 10}
            onClick={() => save.mutate()}
          >
            Record correction
          </Button>
        </div>
      </div>
    </Card>
  );
}

export type { ExamResultsPayload };
