import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Alert, Card, CardHeader, PageHeader } from '../../components/ui';
import { studentExams } from '../../lib/endpoints';
import { ExamCard } from './StudentExamsPage';
import { useSession } from '../auth/useAuth';

/**
 * Deliberately sparse. A student dashboard exists to get them into the right
 * examination and nothing else; everything decorative is a distraction before
 * an exam.
 */
export function StudentDashboard() {
  const { user } = useSession();
  const exams = useQuery({
    queryKey: ['student-exams'],
    queryFn: studentExams.list,
    refetchInterval: 30_000,
  });
  const upcoming = (exams.data ?? []).filter(
    (e) => e.phase !== 'COMPLETED' && e.phase !== 'MISSED',
  );

  return (
    <>
      <PageHeader title={`Welcome, ${user?.fullName ?? ''}`} description={user?.username} />

      <div className="flex flex-col gap-5">
        <Card>
          <CardHeader title="Upcoming examinations" />
          {upcoming.length > 0 ? (
            <ul className="divide-border divide-y">
              {upcoming.map((e) => (
                <ExamCard key={e.examId} exam={e} />
              ))}
            </ul>
          ) : (
            <div className="p-5">
              <Alert tone="info">
                {exams.isLoading
                  ? 'Loading…'
                  : 'You have no examinations assigned yet. When one is scheduled it will appear here with its date, duration and instructions.'}
              </Alert>
            </div>
          )}
          <div className="border-border border-t px-5 py-3 text-sm">
            <Link className="text-brand underline" to="/student/exams">
              All my examinations
            </Link>
          </div>
        </Card>

        <Card>
          <CardHeader title="Before your examination" />
          <ul className="text-ink-muted flex list-disc flex-col gap-2 p-5 pl-9 text-sm">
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
