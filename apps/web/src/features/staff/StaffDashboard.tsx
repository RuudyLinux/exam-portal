import { useQuery } from '@tanstack/react-query';
import { Library, ShieldCheck, UsersRound } from 'lucide-react';
import { Alert, Card, CardHeader, PageHeader, StatCard } from '../../components/ui';
import { academics, students } from '../../lib/endpoints';
import { greeting } from '../../lib/countdown';
import { useSession } from '../auth/useAuth';
import { OverviewPanel } from '../analytics/OverviewPanel';
import { LiveExamStrip } from '../dashboard/LiveExamStrip';
import { NeedsAttention } from '../dashboard/NeedsAttention';

export function StaffDashboard() {
  const { user } = useSession();

  // Both queries are already scoped server-side to this staff member's
  // assignments, so the counts shown are their own, not the institution's.
  const myStudents = useQuery({
    queryKey: ['students', 'count'],
    queryFn: () => students.list({ page: 1, limit: 1 }),
  });
  const mySubjects = useQuery({ queryKey: ['subjects'], queryFn: academics.subjects });
  const firstName = user?.fullName.split(/\s+/)[0] ?? '';

  return (
    <>
      <PageHeader
        eyebrow="Your classes"
        title={
          <>
            {greeting()}, <span className="text-brand-gradient">{firstName}</span>
          </>
        }
        description="Your assigned students, subjects and examinations."
      />

      <LiveExamStrip base="/staff" />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="My students"
          value={myStudents.data?.meta.total ?? '—'}
          icon={<UsersRound className="h-4 w-4" />}
        />
        <StatCard
          label="My subjects"
          value={mySubjects.data?.length ?? '—'}
          icon={<Library className="h-4 w-4" />}
        />
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <OverviewPanel base="/staff" />
        </div>
        <NeedsAttention base="/staff" />
      </div>

      <Card>
        <CardHeader title="What you can do" icon={<ShieldCheck className="h-4 w-4" />} />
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
