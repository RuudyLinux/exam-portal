import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { CalendarDays, ClipboardList, Plus, Users } from 'lucide-react';
import { Button, DataTable, PageHeader, StatusPill, Tabs, type Column } from '../../components/ui';
import { exams, type ExamListRow, type ExamStatusValue } from '../../lib/endpoints';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { hasPermission, useSession } from '../auth/useAuth';

const PAGE_SIZE = 20;

export const STATUS_TONE: Record<
  ExamStatusValue,
  'warning' | 'info' | 'success' | 'neutral' | 'danger'
> = {
  DRAFT: 'neutral',
  READY_FOR_PUBLICATION: 'warning',
  PUBLISHED: 'info',
  LIVE: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'danger',
  REJECTED: 'danger',
};

const STATUS_TAB_LABEL: Record<ExamStatusValue, string> = {
  DRAFT: 'Draft',
  READY_FOR_PUBLICATION: 'Ready for publication',
  PUBLISHED: 'Published',
  LIVE: 'Live',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
  REJECTED: 'Rejected',
};

export const titleCase = (s: string): string => s.charAt(0) + s.slice(1).toLowerCase();

export const formatWindow = (start: string, end: string): string => {
  const f = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return `${f.format(new Date(start))} → ${f.format(new Date(end))}`;
};

/** Both /admin/exams and /staff/exams use this page; links stay inside the current portal. */
export function useExamBase(): string {
  return useLocation().pathname.startsWith('/staff') ? '/staff/exams' : '/admin/exams';
}

export function ExamsPage() {
  const { user } = useSession();
  const base = useExamBase();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebouncedValue(search.trim(), 300);

  const list = useQuery({
    queryKey: ['exams', { q, status, page }],
    queryFn: () =>
      exams.list({ q: q || undefined, status: status || undefined, page, limit: PAGE_SIZE }),
    placeholderData: (prev) => prev,
  });

  const total = list.data?.meta.total ?? 0;

  const columns: Column<ExamListRow>[] = [
    {
      key: 'exam',
      header: 'Exam',
      cell: (e) => (
        <div className="min-w-0">
          <Link
            className="text-ink hover:text-brand font-semibold transition-colors"
            to={`${base}/${e.id}`}
          >
            {e.name}
          </Link>
          <span className="text-ink-subtle block text-xs">
            {e.durationMinutes} min · by {e.createdBy.fullName}
          </span>
        </div>
      ),
    },
    {
      key: 'window',
      header: 'Window',
      cell: (e) => (
        <span className="text-ink-muted inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
          <CalendarDays className="h-3.5 w-3.5" />
          {formatWindow(e.windowStart, e.windowEnd)}
        </span>
      ),
    },
    {
      key: 'questions',
      header: 'Questions',
      className: 'tabular-nums',
      cell: (e) => e.totalQuestions,
    },
    { key: 'marks', header: 'Marks', className: 'tabular-nums', cell: (e) => Number(e.totalMarks) },
    {
      key: 'students',
      header: 'Students',
      className: 'tabular-nums',
      cell: (e) => (
        <span className="inline-flex items-center gap-1.5">
          <Users className="text-ink-subtle h-3.5 w-3.5" />
          {e._count.eligibleStudents}
        </span>
      ),
    },
    { key: 'status', header: 'Status', cell: (e) => <StatusPill status={e.status} /> },
  ];

  return (
    <>
      <PageHeader
        title="Examinations"
        description={
          user?.role === 'STAFF'
            ? 'Exams you created, or that target your batches.'
            : 'All examinations on this server.'
        }
        action={
          hasPermission(user, 'exam.create') ? (
            <Link to={`${base}/new`}>
              <Button variant="gradient" icon={<Plus className="h-4 w-4" />}>
                New exam
              </Button>
            </Link>
          ) : undefined
        }
      />

      <Tabs
        value={status || 'ALL'}
        onValueChange={(v) => {
          setStatus(v === 'ALL' ? '' : v);
          setPage(1);
        }}
        items={[
          { value: 'ALL', label: 'All' },
          ...(Object.keys(STATUS_TAB_LABEL) as ExamStatusValue[]).map((s) => ({
            value: s,
            label: STATUS_TAB_LABEL[s],
          })),
        ]}
      >
        {null}
      </Tabs>

      <DataTable
        columns={columns}
        rows={list.data?.data}
        rowKey={(e) => e.id}
        loading={list.isLoading}
        error={list.isError ? 'Could not load exams. Check the server connection.' : null}
        search={{
          value: search,
          onChange: (v) => {
            setSearch(v);
            setPage(1);
          },
          placeholder: 'Exam name',
        }}
        empty={{
          icon: <ClipboardList className="h-6 w-6" />,
          title: 'No exams found',
          hint: q || status ? 'Nothing matches these filters.' : 'Create your first exam.',
        }}
        pagination={
          total > PAGE_SIZE ? { page, limit: PAGE_SIZE, total, onPageChange: setPage } : undefined
        }
      />
    </>
  );
}
