import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { studentResults } from '../../lib/endpoints';
import { ReviewList } from '../results/ReviewList';

/** Released results only: the server lists nothing that has not been released. */
export function StudentResultsPage({ embedded = false }: { embedded?: boolean } = {}) {
  const list = useQuery({ queryKey: ['student-results'], queryFn: studentResults.list });
  const rows = list.data ?? [];

  return (
    <>
      {embedded ? null : (
        <PageHeader
          title="My Results"
          description="Results appear here when your examiner releases them."
        />
      )}
      {list.isLoading ? (
        <EmptyState title="Loading…" />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No results released yet"
            hint="Check back after your examiner publishes them."
          />
        </Card>
      ) : (
        <Card>
          <ul className="divide-border divide-y">
            {rows.map((r) => (
              <li
                key={r.sessionId}
                className="hover:bg-surface-muted relative flex flex-wrap items-center gap-4 px-5 py-4 transition-colors duration-150"
              >
                <span
                  className={
                    r.passed
                      ? 'bg-success-subtle text-success font-display inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold tabular-nums'
                      : 'bg-danger-subtle text-danger font-display inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold tabular-nums'
                  }
                >
                  {Math.round(r.percentage)}%
                </span>
                <div className="min-w-0 flex-1">
                  <Link
                    className="text-ink font-semibold after:absolute after:inset-0"
                    to={`/student/results/${r.sessionId}`}
                  >
                    {r.examName}
                  </Link>
                  <p className="text-ink-muted mt-0.5 text-sm tabular-nums">
                    {r.marksObtained} / {r.maxMarks} marks
                  </p>
                </div>
                <Badge tone={r.passed ? 'success' : 'danger'}>
                  {r.passed ? 'Passed' : 'Not passed'}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}

export function StudentResultDetailPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const q = useQuery({
    queryKey: ['student-result', sessionId],
    queryFn: () => studentResults.detail(sessionId!),
    retry: false,
  });

  if (q.isLoading) return <EmptyState title="Loading…" />;
  if (!q.data) {
    return (
      <EmptyState
        title="This result is not available"
        hint={
          q.error instanceof ApiError && q.error.status === 403
            ? 'It has not been released yet.'
            : undefined
        }
      />
    );
  }
  const d = q.data;

  return (
    <>
      <PageHeader title={d.examName} description={`Attempt ${d.attemptNo}`} />
      <div className="flex max-w-3xl flex-col gap-5">
        <Card>
          <div className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-4">
            {[
              ['Marks', `${d.marksObtained} / ${d.maxMarks}`],
              ['Percentage', `${d.percentage}%`],
              ['Rank', d.rank ?? '—'],
              ['Percentile', d.percentile ?? '—'],
            ].map(([k, v]) => (
              <div key={String(k)}>
                <p className="text-ink-subtle text-xs uppercase">{k}</p>
                <p className="text-ink text-xl font-semibold tabular-nums">{v}</p>
              </div>
            ))}
          </div>
          <div className="border-border border-t px-5 py-3 text-sm">
            <Badge tone={d.passed ? 'success' : 'danger'}>
              {d.passed ? 'Passed' : 'Not passed'}
            </Badge>
            <span className="text-ink-muted ml-3">
              {d.correctCount} correct · {d.incorrectCount} wrong · {d.unansweredCount} not answered
            </span>
            {d.leaderboardAvailable ? (
              <Link className="text-brand ml-3 underline" to={`/student/leaderboard/${d.examId}`}>
                View leaderboard
              </Link>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader title="By subject" />
          <ul className="divide-border divide-y text-sm">
            {d.breakdown.map((b) => (
              <li key={b.subject.code} className="flex justify-between px-5 py-2.5">
                <span>{b.subject.name}</span>
                <span className="text-ink-muted tabular-nums">
                  {b.marksObtained} / {b.maxMarks}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        {d.reviewAvailable ? (
          <Link
            className="text-brand text-sm underline"
            to={`/student/results/${d.sessionId}/review`}
          >
            Review your answers
          </Link>
        ) : (
          <Alert tone="info">Answer review is not available for this exam.</Alert>
        )}
      </div>
    </>
  );
}

export function StudentReviewPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const q = useQuery({
    queryKey: ['student-review', sessionId],
    queryFn: () => studentResults.review(sessionId!),
    retry: false,
  });

  if (q.isLoading) return <EmptyState title="Loading…" />;
  if (!q.data)
    return (
      <EmptyState
        title="Review is not available"
        hint="Your examiner has not opened answer review for this exam."
      />
    );

  return (
    <>
      <PageHeader title="Review your answers" />
      <Card className="max-w-3xl">
        <ReviewList questions={q.data} />
      </Card>
    </>
  );
}
