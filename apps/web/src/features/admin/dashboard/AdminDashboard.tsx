import { useQuery } from '@tanstack/react-query';
import { BookOpen, GraduationCap, Library, Users } from 'lucide-react';
import { PageHeader, StatCard } from '../../../components/ui';
import { OverviewPanel } from '../../analytics/OverviewPanel';
import { LiveExamStrip } from '../../dashboard/LiveExamStrip';
import { NeedsAttention } from '../../dashboard/NeedsAttention';
import { academics, staff, students } from '../../../lib/endpoints';
import { greeting } from '../../../lib/countdown';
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
  const firstName = user?.fullName.split(/\s+/)[0] ?? '';

  return (
    <>
      <PageHeader
        eyebrow="Examination server"
        title={
          <>
            {greeting()}, <span className="text-brand-gradient">{firstName}</span>
          </>
        }
        description="Here's what's happening across your institution today."
      />

      <LiveExamStrip base="/admin" />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Students"
          value={studentCount.data?.meta.total ?? '—'}
          icon={<GraduationCap className="h-4 w-4" />}
        />
        <StatCard
          label="Staff"
          value={staffCount.data?.meta.total ?? '—'}
          icon={<Users className="h-4 w-4" />}
        />
        <StatCard
          label="Subjects"
          value={subjects.data?.length ?? '—'}
          icon={<Library className="h-4 w-4" />}
        />
        <StatCard
          label="Questions in bank"
          value={questionCount}
          icon={<BookOpen className="h-4 w-4" />}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <OverviewPanel base="/admin" />
        </div>
        <NeedsAttention base="/admin" />
      </div>
    </>
  );
}
