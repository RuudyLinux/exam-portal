import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  SelectField,
  Table,
  Td,
  TextField,
  Th,
} from '../../components/ui';
import { exams, type ExamStatusValue } from '../../lib/endpoints';
import { hasPermission, useSession } from '../auth/useAuth';

const PAGE_SIZE = 20;

export const STATUS_TONE: Record<
  ExamStatusValue,
  'warning' | 'info' | 'success' | 'neutral' | 'danger'
> = {
  DRAFT: 'warning',
  PUBLISHED: 'info',
  LIVE: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'danger',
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

  const list = useQuery({
    queryKey: ['exams', { search, status, page }],
    queryFn: () =>
      exams.list({ q: search || undefined, status: status || undefined, page, limit: PAGE_SIZE }),
  });

  const total = list.data?.meta.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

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
              <Button>New exam</Button>
            </Link>
          ) : undefined
        }
      />

      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <TextField
          label="Search"
          placeholder="Exam name"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <SelectField
          label="Status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Any</option>
          {(['DRAFT', 'PUBLISHED', 'LIVE', 'CLOSED', 'CANCELLED'] as const).map((s) => (
            <option key={s} value={s}>
              {titleCase(s)}
            </option>
          ))}
        </SelectField>
      </div>

      <Card>
        {list.isLoading ? (
          <EmptyState title="Loading exams…" />
        ) : list.isError ? (
          <EmptyState title="Could not load exams" hint="Check the server connection." />
        ) : total === 0 ? (
          <EmptyState
            title="No exams found"
            hint={search || status ? 'Nothing matches these filters.' : 'Create your first exam.'}
          />
        ) : (
          <Table
            head={
              <tr>
                <Th>Exam</Th>
                <Th>Window</Th>
                <Th>Questions</Th>
                <Th>Marks</Th>
                <Th>Students</Th>
                <Th>Status</Th>
              </tr>
            }
          >
            {list.data!.data.map((e) => (
              <tr key={e.id} className="hover:bg-surface-muted">
                <Td>
                  <Link className="text-brand font-medium underline" to={`${base}/${e.id}`}>
                    {e.name}
                  </Link>
                  <span className="text-ink-subtle block text-xs">
                    {e.durationMinutes} min · by {e.createdBy.fullName}
                  </span>
                </Td>
                <Td className="text-xs">{formatWindow(e.windowStart, e.windowEnd)}</Td>
                <Td className="tabular-nums">{e.totalQuestions}</Td>
                <Td className="tabular-nums">{Number(e.totalMarks)}</Td>
                <Td className="tabular-nums">{e._count.eligibleStudents}</Td>
                <Td>
                  <Badge tone={STATUS_TONE[e.status]}>{titleCase(e.status)}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {pageCount > 1 ? (
        <div className="text-ink-muted mt-4 flex items-center justify-between text-sm">
          <span>
            Page {page} of {pageCount} · {total} exams
          </span>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= pageCount}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
