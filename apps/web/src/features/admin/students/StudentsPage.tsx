import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { GraduationCap, Upload } from 'lucide-react';
import { Badge, Button, DataTable, PageHeader, type Column } from '../../../components/ui';
import { students } from '../../../lib/endpoints';
import { useDebouncedValue } from '../../../lib/useDebouncedValue';
import { hasPermission, useSession } from '../../auth/useAuth';
import { StudentImportDialog } from './StudentImportDialog';

const PAGE_SIZE = 25;

type StudentRow = Awaited<ReturnType<typeof students.list>>['data'][number];

const COLUMNS: Column<StudentRow>[] = [
  {
    key: 'name',
    header: 'Student',
    cell: (s) => (
      <div className="flex items-center gap-3">
        <span className="bg-brand-subtle text-brand inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold">
          {s.user.fullName.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="text-ink truncate font-medium">{s.user.fullName}</p>
          <p className="text-ink-subtle font-mono text-xs">{s.studentCode}</p>
        </div>
      </div>
    ),
  },
  { key: 'roll', header: 'Roll no.', cell: (s) => s.rollNo ?? '—' },
  { key: 'class', header: 'Class', cell: (s) => s.class?.name ?? '—' },
  { key: 'batch', header: 'Batch', cell: (s) => s.batch?.name ?? '—' },
  {
    key: 'status',
    header: 'Status',
    cell: (s) => (
      <div className="flex flex-wrap gap-1.5">
        <Badge tone={s.user.status === 'ACTIVE' ? 'success' : 'neutral'}>
          {s.user.status === 'ACTIVE' ? 'Active' : 'Inactive'}
        </Badge>
        {s.user.mustChangePassword ? <Badge tone="warning">Password reset pending</Badge> : null}
      </div>
    ),
  },
];

export function StudentsPage() {
  const { user } = useSession();
  const [params] = useSearchParams();
  // The command palette links here with ?q= to land on one student — also
  // when this page is already open, so follow the URL, not just its first value.
  const urlQ = params.get('q');
  const [search, setSearch] = useState(() => urlQ ?? '');
  const [page, setPage] = useState(1);
  useEffect(() => {
    if (urlQ !== null) {
      setSearch(urlQ);
      setPage(1);
    }
  }, [urlQ]);
  const [importOpen, setImportOpen] = useState(false);
  const q = useDebouncedValue(search.trim(), 300);

  const query = useQuery({
    queryKey: ['students', { q, page }],
    queryFn: () => students.list({ q: q || undefined, page, limit: PAGE_SIZE }),
    placeholderData: (prev) => prev,
  });

  const total = query.data?.meta.total ?? 0;

  return (
    <>
      <PageHeader
        title="Students"
        description={
          user?.role === 'STAFF'
            ? 'Students in the batches assigned to you.'
            : 'All students registered on this server.'
        }
        action={
          hasPermission(user, 'student.import') ? (
            <Button
              variant="gradient"
              icon={<Upload className="h-4 w-4" />}
              onClick={() => setImportOpen(true)}
            >
              Import CSV
            </Button>
          ) : undefined
        }
      />

      <DataTable
        columns={COLUMNS}
        rows={query.data?.data}
        rowKey={(s) => s.id}
        loading={query.isLoading}
        error={query.isError ? 'Could not load students. Check the server connection.' : null}
        search={{
          value: search,
          onChange: (v) => {
            setSearch(v);
            setPage(1);
          },
          placeholder: 'Name, student ID or roll number',
        }}
        empty={{
          icon: <GraduationCap className="h-6 w-6" />,
          title: 'No students found',
          hint: q
            ? 'No student matches that search.'
            : 'Import a CSV or add students individually to get started.',
        }}
        pagination={
          total > PAGE_SIZE
            ? { page, limit: PAGE_SIZE, total, onPageChange: setPage }
            : undefined
        }
      />

      <StudentImportDialog open={importOpen} onClose={() => setImportOpen(false)} />
    </>
  );
}
