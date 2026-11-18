import { useQuery } from '@tanstack/react-query';
import { Alert, Card, CardHeader, PageHeader, StatCard } from '../../../components/ui';
import { academics, staff, students } from '../../../lib/endpoints';
import { useSession } from '../../auth/useAuth';

export function AdminDashboard() {
  const { user } = useSession();

  const studentCount = useQuery({
    queryKey: ['students', 'count'],
    queryFn: () => students.list({ page: 1, limit: 1 }),
  });
  const staffCount = useQuery({
    queryKey: ['staff', 'count'],
    queryFn: () => staff.list({ page: 1, limit: 1 }),
  });
  const subjects = useQuery({ queryKey: ['subjects'], queryFn: academics.subjects });

  const questionCount = (subjects.data ?? []).reduce((sum, s) => sum + s._count.questions, 0);

  return (
    <>
      <PageHeader
        title={`Welcome, ${user?.fullName ?? ''}`}
        description="Examination server overview."
      />

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Students" value={studentCount.data?.meta.total ?? '—'} />
        <StatCard label="Staff" value={staffCount.data?.meta.total ?? '—'} />
        <StatCard label="Subjects" value={subjects.data?.length ?? '—'} />
        <StatCard label="Questions in bank" value={questionCount} />
      </div>

      <Card>
        <CardHeader title="Examinations" />
        <div className="p-5">
          <Alert tone="info" title="Not built yet">
            Examination creation, the question bank, live monitoring and results arrive in Phases
            2&ndash;8. The counters above are live; everything examination-related is still
            scheduled work.
          </Alert>
        </div>
      </Card>
    </>
  );
}
