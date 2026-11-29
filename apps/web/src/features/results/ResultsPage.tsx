import { useQuery } from '@tanstack/react-query';
import { Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DataTable, PageHeader, StatusPill, type Column } from '../../components/ui';
import { exams, type ExamListRow } from '../../lib/endpoints';
import { formatWindow, useExamBase } from '../exams/ExamsPage';

/** The exams that can have results: anything past draft. */
export function ResultsPage() {
  const base = useExamBase();
  const list = useQuery({
    queryKey: ['exams', 'for-results'],
    queryFn: () => exams.list({ limit: 100 }),
  });
  const rows = list.data
    ? list.data.data.filter((e) => e.status !== 'DRAFT' && e.status !== 'CANCELLED')
    : undefined;

  const columns: Column<ExamListRow>[] = [
    {
      key: 'exam',
      header: 'Exam',
      cell: (e) => (
        <Link className="text-ink hover:text-brand font-semibold" to={`${base}/${e.id}/results`}>
          {e.name}
        </Link>
      ),
    },
    {
      key: 'window',
      header: 'Window',
      className: 'text-xs whitespace-nowrap',
      cell: (e) => formatWindow(e.windowStart, e.windowEnd),
    },
    {
      key: 'students',
      header: 'Students',
      className: 'tabular-nums',
      cell: (e) => e._count.eligibleStudents,
    },
    { key: 'status', header: 'Status', cell: (e) => <StatusPill status={e.status} /> },
  ];

  return (
    <>
      <PageHeader
        title="Results & analytics"
        description="Scores, rankings and release for each examination."
      />
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(e) => e.id}
        loading={list.isLoading}
        error={list.isError ? 'Could not load exams. Check the server connection.' : null}
        empty={{
          icon: <Trophy className="h-6 w-6" />,
          title: 'No results yet',
          hint: 'Results appear here once an exam has been published.',
        }}
      />
    </>
  );
}
