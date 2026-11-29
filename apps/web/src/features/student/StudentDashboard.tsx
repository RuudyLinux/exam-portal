import { useQuery } from '@tanstack/react-query';
import { Award, CalendarDays, ChevronRight, Lightbulb, TrendingUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card, CardHeader, EmptyState, Skeleton, StatCard } from '../../components/ui';
import { studentExams, studentResults } from '../../lib/endpoints';
import { greeting } from '../../lib/countdown';
import { ExamCard } from './StudentExamsPage';
import { NextExamHero } from './NextExamHero';
import { useSession } from '../auth/useAuth';

const PHASE_ORDER = { IN_PROGRESS: 0, AVAILABLE: 1, UPCOMING: 2 } as const;

/**
 * Gets a student into the right examination first; everything else is
 * secondary and kept calm.
 */
export function StudentDashboard() {
  const { user } = useSession();
  const exams = useQuery({
    queryKey: ['student-exams'],
    queryFn: studentExams.list,
    refetchInterval: 30_000,
  });
  const results = useQuery({ queryKey: ['student-results'], queryFn: studentResults.list });

  const upcoming = (exams.data ?? [])
    .filter((e) => e.phase === 'IN_PROGRESS' || e.phase === 'AVAILABLE' || e.phase === 'UPCOMING')
    .sort(
      (a, b) =>
        PHASE_ORDER[a.phase as keyof typeof PHASE_ORDER] -
          PHASE_ORDER[b.phase as keyof typeof PHASE_ORDER] ||
        new Date(a.windowStart).getTime() - new Date(b.windowStart).getTime(),
    );
  const [next, ...rest] = upcoming;

  const released = results.data ?? [];
  const average = released.length
    ? Math.round(released.reduce((s, r) => s + r.percentage, 0) / released.length)
    : null;
  const passed = released.filter((r) => r.passed).length;
  const firstName = user?.fullName.split(/\s+/)[0] ?? '';

  return (
    <>
      <header className="mb-6">
        <p className="text-ink-muted text-sm font-medium">{greeting()},</p>
        <h1 className="text-ink text-3xl font-extrabold tracking-tight">
          {firstName} <span className="text-brand-gradient">— you&apos;ve got this.</span>
        </h1>
      </header>

      <div className="flex flex-col gap-6">
        {exams.isLoading ? (
          <Skeleton className="h-52 w-full rounded-3xl" />
        ) : next ? (
          <NextExamHero exam={next} />
        ) : (
          <Card>
            <EmptyState
              icon={<CalendarDays className="h-6 w-6" />}
              title="You have no examinations assigned yet"
              hint="When one is scheduled it will appear here with its date, duration and instructions."
            />
          </Card>
        )}

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
          <StatCard
            label="Average score"
            value={average === null ? '—' : `${average}%`}
            icon={<TrendingUp className="h-4 w-4" />}
            trend={released.length > 1 ? released.map((r) => r.percentage).reverse() : undefined}
          />
          <StatCard
            label="Exams passed"
            value={released.length ? `${passed}/${released.length}` : '—'}
            icon={<Award className="h-4 w-4" />}
          />
          <div className="col-span-2 lg:col-span-1">
            <StatCard
              label="Coming up"
              value={upcoming.length}
              hint={upcoming.length === 1 ? 'examination' : 'examinations'}
              icon={<CalendarDays className="h-4 w-4" />}
            />
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader
              title="Also coming up"
              action={
                <Link className="text-brand text-sm font-semibold" to="/student/exams">
                  All exams
                </Link>
              }
            />
            {rest.length > 0 ? (
              <ul className="divide-border divide-y">
                {rest.map((e) => (
                  <ExamCard key={e.examId} exam={e} />
                ))}
              </ul>
            ) : (
              <p className="text-ink-subtle px-5 py-6 text-sm">Nothing else scheduled.</p>
            )}
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader title="Recent results" />
            {released.length > 0 ? (
              <ul className="divide-border divide-y">
                {released.slice(0, 4).map((r) => (
                  <li key={r.sessionId}>
                    <Link
                      to={`/student/results/${r.sessionId}`}
                      className="hover:bg-surface-muted flex items-center gap-3 px-5 py-3 transition-colors duration-150"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="text-ink block truncate text-sm font-semibold">
                          {r.examName}
                        </span>
                        <span className={r.passed ? 'text-success text-xs' : 'text-danger text-xs'}>
                          {r.passed ? 'Passed' : 'Not passed'}
                        </span>
                      </span>
                      <span className="font-display text-ink text-lg font-bold tabular-nums">
                        {Math.round(r.percentage)}%
                      </span>
                      <ChevronRight className="text-ink-subtle h-4 w-4" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={<Award className="h-6 w-6" />}
                title="No results yet"
                hint="They'll appear here once released."
              />
            )}
          </Card>
        </div>

        <Card>
          <CardHeader title="Before your examination" icon={<Lightbulb className="h-4 w-4" />} />
          <ul className="text-ink-muted grid gap-3 p-5 text-sm sm:grid-cols-2">
            <li>Sign in on the examination computer using the ID issued to you.</li>
            <li>Read the instructions screen fully before starting — the timer begins on start.</li>
            <li>
              Your answers are saved to the server as you go. If the computer restarts, sign back in
              and you will return to the same paper with your answers intact.
            </li>
            <li>
              The remaining time is kept by the server, so it keeps running if you disconnect. Raise
              your hand immediately if anything goes wrong.
            </li>
          </ul>
        </Card>
      </div>
    </>
  );
}
