import { useQuery } from '@tanstack/react-query';
import { CalendarDays, FileCheck2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DataTable, PageHeader, type Column } from '../../components/ui';
import { exams, type ExamListRow } from '../../lib/endpoints';
import { formatWindow } from './ExamsPage';

const QUEUE_KEY = ['exams', 'publication-queue'] as const;

/** Exams staff have submitted, oldest submission first: the Admin's to decide. */
export function PublicationQueuePage() {
  const q = useQuery({
    queryKey: QUEUE_KEY,
    queryFn: () => exams.list({ status: 'READY_FOR_PUBLICATION', page: 1, limit: 100 }),
    refetchInterval: 30_000,
  });
  const rows = q.data
    ? [...q.data.data].sort(
        (a, b) =>
          new Date(a.pendingSubmission?.submittedAt ?? 0).getTime() -
          new Date(b.pendingSubmission?.submittedAt ?? 0).getTime(),
      )
    : undefined;

  const columns: Column<ExamListRow>[] = [
    {
      key: 'exam',
      header: 'Exam',
      cell: (e) => (
        <Link
          className="text-ink hover:text-brand font-semibold"
          to={`/admin/exams/${e.id}/overview`}
        >
          {e.name}
        </Link>
      ),
    },
    {
      key: 'version',
      header: 'Version',
      className: 'tabular-nums',
      cell: (e) => (e.pendingSubmission ? `v${e.pendingSubmission.version}` : '—'),
    },
    {
      key: 'by',
      header: 'Submitted by',
      cell: (e) => e.pendingSubmission?.submittedBy?.fullName ?? '—',
    },
    {
      key: 'when',
      header: 'Submitted',
      className: 'text-xs whitespace-nowrap',
      cell: (e) =>
        e.pendingSubmission ? new Date(e.pendingSubmission.submittedAt).toLocaleString() : '—',
    },
    {
      key: 'window',
      header: 'Scheduled window',
      cell: (e) => (
        <span className="text-ink-muted inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
          <CalendarDays className="h-3.5 w-3.5" />
          {formatWindow(e.windowStart, e.windowEnd)}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Publication queue"
        description="Examinations submitted by staff. Publish exactly what was submitted, or return it with feedback, or reject it."
      />
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(e) => e.id}
        loading={q.isLoading}
        error={q.isError ? 'Could not load the queue. Check the server connection.' : null}
        empty={{
          icon: <FileCheck2 className="h-6 w-6" />,
          title: 'Nothing awaiting publication',
          hint: 'Exams appear here when staff submit them.',
        }}
      />
    </>
  );
}

/** Pending count for the sidebar badge and dashboard; only queried by publishers. */
export function usePendingPublicationCount(enabled: boolean): number {
  const q = useQuery({
    queryKey: ['exams', 'publication-queue', 'count'],
    queryFn: () => exams.list({ status: 'READY_FOR_PUBLICATION', page: 1, limit: 1 }),
    enabled,
    staleTime: 30_000,
  });
  return enabled ? (q.data?.meta.total ?? 0) : 0;
}
