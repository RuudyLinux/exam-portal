import { useQuery } from '@tanstack/react-query';
import { Alert, Card, CardHeader, PageHeader, StatCard } from '../../components/ui';
import { academics, students } from '../../lib/endpoints';
import { useSession } from '../auth/useAuth';

export function StaffDashboard() {
  const { user } = useSession();

  // Both queries are already scoped server-side to this staff member's
  // assignments, so the counts shown are their own, not the institution's.
  const myStudents = useQuery({
    queryKey: ['students', 'count'],
    queryFn: () => students.list({ page: 1, limit: 1 }),
  });
  const mySubjects = useQuery({ queryKey: ['subjects'], queryFn: academics.subjects });

  return (
    <>
      <PageHeader
        title={`Welcome, ${user?.fullName ?? ''}`}
        description="Your assigned students, subjects and examinations."
      />

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="My students" value={myStudents.data?.meta.total ?? '—'} />
        <StatCard label="My subjects" value={mySubjects.data?.length ?? '—'} />
        <StatCard label="Active examinations" value="—" hint="Phase 7" />
        <StatCard label="Awaiting review" value="—" hint="Phase 7" />
      </div>

      <Card>
        <CardHeader title="What you can do" />
        <div className="p-5">
          {(user?.permissions.length ?? 0) <= 4 ? (
            <Alert tone="warning" title="No additional permissions granted">
              You can view your assigned students and subjects. Ask an administrator to grant
              question or examination permissions if you need them.
            </Alert>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {user?.permissions.map((code) => (
                <li
                  key={code}
                  className="bg-surface-sunken text-ink-muted rounded-full px-2.5 py-1 font-mono text-xs"
                >
                  {code}
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </>
  );
}
