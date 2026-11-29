import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, CardHeader, EmptyState, PageHeader } from '../../components/ui';
import { studentExams, type StudentExamRow } from '../../lib/endpoints';
import { formatCountdown, useNow } from '../../lib/countdown';
import { cn } from '../../lib/cn';

const PHASE: Record<
  StudentExamRow['phase'],
  { label: string; tone: 'info' | 'success' | 'warning' | 'neutral' | 'danger' }
> = {
  UPCOMING: { label: 'Upcoming', tone: 'info' },
  AVAILABLE: { label: 'Open now', tone: 'success' },
  IN_PROGRESS: { label: 'In progress', tone: 'warning' },
  COMPLETED: { label: 'Completed', tone: 'neutral' },
  MISSED: { label: 'Missed', tone: 'danger' },
};

const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const monthFmt = new Intl.DateTimeFormat(undefined, { month: 'short' });

export function ExamCard({ exam }: { exam: StudentExamRow }) {
  const phase = PHASE[exam.phase];
  const now = useNow(exam.phase === 'UPCOMING' ? 1000 : 60_000);
  return (
    <li className="flex flex-wrap items-center gap-4 px-5 py-4">
      <span
        className={cn(
          'inline-flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl text-center leading-none',
          exam.phase === 'AVAILABLE' || exam.phase === 'IN_PROGRESS'
            ? 'bg-brand-gradient text-white'
            : 'bg-surface-sunken text-ink-muted',
        )}
        aria-hidden="true"
      >
        <span className="text-[10px] font-semibold uppercase">
          {monthFmt.format(new Date(exam.windowStart))}
        </span>
        <span className="font-display text-lg font-extrabold">
          {new Date(exam.windowStart).getDate()}
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-ink font-semibold">{exam.name}</p>
        <p className="text-ink-muted mt-0.5 text-sm">
          {fmt.format(new Date(exam.windowStart))} → {fmt.format(new Date(exam.windowEnd))}
        </p>
        <p className="text-ink-subtle mt-0.5 text-xs">
          {exam.durationMinutes} minutes · {exam.totalQuestions} questions · {exam.totalMarks} marks
          {exam.maxAttempts > 1
            ? ` · ${exam.attemptsLeft} of ${exam.maxAttempts} attempts left`
            : ''}
        </p>
      </div>
      <div className="flex items-center gap-3">
        {exam.phase === 'UPCOMING' ? (
          <span className="text-right">
            <span className="text-ink-subtle block text-[11px] font-medium">Starts in</span>
            <span role="timer" className="font-display text-ink text-sm font-bold tabular-nums">
              {formatCountdown(new Date(exam.windowStart).getTime() - now)}
            </span>
          </span>
        ) : (
          <Badge tone={phase.tone}>{phase.label}</Badge>
        )}
        {exam.phase === 'AVAILABLE' || exam.phase === 'IN_PROGRESS' ? (
          <Link to={`/student/exams/${exam.examId}`}>
            <Button variant="gradient">{exam.phase === 'IN_PROGRESS' ? 'Resume' : 'Start'}</Button>
          </Link>
        ) : exam.phase === 'UPCOMING' ? (
          <Link to={`/student/exams/${exam.examId}`}>
            <Button variant="secondary">Instructions</Button>
          </Link>
        ) : exam.lastSessionId ? (
          <Link to={`/student/submissions/${exam.lastSessionId}`}>
            <Button variant="secondary">View submission</Button>
          </Link>
        ) : null}
      </div>
    </li>
  );
}

export function StudentExamsPage() {
  const list = useQuery({
    queryKey: ['student-exams'],
    queryFn: studentExams.list,
    refetchInterval: 30_000,
  });
  const rows = list.data ?? [];
  const live = rows.filter((e) => e.phase === 'IN_PROGRESS' || e.phase === 'AVAILABLE');
  const upcoming = rows.filter((e) => e.phase === 'UPCOMING');
  const past = rows.filter((e) => e.phase === 'COMPLETED' || e.phase === 'MISSED');

  return (
    <>
      <PageHeader title="My Examinations" description="Exams assigned to you." />
      {list.isLoading ? (
        <EmptyState title="Loading…" />
      ) : list.isError ? (
        <EmptyState
          title="Could not load your examinations"
          hint="Check the connection and reload."
        />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No examinations assigned"
            hint="When one is scheduled it will appear here."
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-5">
          {[
            ['Open now', live],
            ['Upcoming', upcoming],
            ['Past', past],
          ].map(([title, items]) =>
            (items as StudentExamRow[]).length ? (
              <Card key={title as string}>
                <CardHeader title={title as string} />
                <ul className="divide-border divide-y">
                  {(items as StudentExamRow[]).map((e) => (
                    <ExamCard key={e.examId} exam={e} />
                  ))}
                </ul>
              </Card>
            ) : null,
          )}
        </div>
      )}
    </>
  );
}
