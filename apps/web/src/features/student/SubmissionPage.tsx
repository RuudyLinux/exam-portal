import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Alert, Card, CardHeader, EmptyState, PageHeader } from '../../components/ui';
import { examSession } from '../../lib/endpoints';

/** What a student may see of a finished exam: counts, and the score only once released. */
export function SubmissionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const q = useQuery({
    queryKey: ['summary', sessionId],
    queryFn: () => examSession.summary(sessionId!),
    retry: false,
  });

  if (q.isLoading) return <EmptyState title="Loading…" />;
  if (!q.data) return <EmptyState title="Submission not found" />;
  const s = q.data;

  return (
    <>
      <PageHeader
        title="Your submission"
        description={s.submittedAt ? new Date(s.submittedAt).toLocaleString() : undefined}
      />
      <div className="flex max-w-2xl flex-col gap-5">
        {s.status === 'AUTO_SUBMITTED' ? (
          <Alert tone="info">
            Time ran out, so this exam was submitted automatically with the answers you had saved.
          </Alert>
        ) : null}
        <Card>
          <CardHeader title="Summary" />
          <dl className="grid grid-cols-2 gap-4 p-5 text-sm sm:grid-cols-4">
            {[
              ['Questions', s.total],
              ['Answered', s.answered],
              ['Not answered', s.notAnswered + s.notVisited],
              ['Marked', s.marked],
            ].map(([k, v]) => (
              <div key={String(k)}>
                <dt className="text-ink-subtle text-xs uppercase">{k}</dt>
                <dd className="text-ink text-xl font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card>
          <CardHeader title="Result" />
          <div className="p-5 text-sm">
            {s.result ? (
              <p className="text-ink">
                <strong className="text-xl">{s.result.marksObtained}</strong> / {s.result.maxMarks}{' '}
                · {s.result.percentage}% · {s.result.passed ? 'Passed' : 'Not passed'}
              </p>
            ) : (
              <p className="text-ink-muted">Your result has not been released yet.</p>
            )}
          </div>
        </Card>
        <Link className="text-brand text-sm underline" to="/student/exams">
          Back to my examinations
        </Link>
      </div>
    </>
  );
}
