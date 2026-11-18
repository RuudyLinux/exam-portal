import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Table,
  Td,
  TextField,
  Th,
} from '../../../components/ui';
import { students } from '../../../lib/endpoints';
import { hasPermission, useSession } from '../../auth/useAuth';
import { StudentImportDialog } from './StudentImportDialog';

const PAGE_SIZE = 25;

export function StudentsPage() {
  const { user } = useSession();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [importOpen, setImportOpen] = useState(false);

  const query = useQuery({
    queryKey: ['students', { search, page }],
    queryFn: () => students.list({ q: search || undefined, page, limit: PAGE_SIZE }),
  });

  const total = query.data?.meta.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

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
            <Button onClick={() => setImportOpen(true)}>Import CSV</Button>
          ) : undefined
        }
      />

      <div className="mb-4 max-w-xs">
        <TextField
          label="Search"
          placeholder="Name, student ID or roll number"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      <Card>
        {query.isLoading ? (
          <EmptyState title="Loading students…" />
        ) : query.isError ? (
          <EmptyState title="Could not load students" hint="Check the server connection." />
        ) : total === 0 ? (
          <EmptyState
            title="No students found"
            hint={
              search
                ? 'No student matches that search.'
                : 'Import a CSV or add students individually to get started.'
            }
          />
        ) : (
          <Table
            head={
              <tr>
                <Th>Student ID</Th>
                <Th>Name</Th>
                <Th>Roll no.</Th>
                <Th>Class</Th>
                <Th>Batch</Th>
                <Th>Status</Th>
              </tr>
            }
          >
            {query.data!.data.map((student) => (
              <tr key={student.id} className="hover:bg-surface-muted">
                <Td className="font-mono text-xs">{student.studentCode}</Td>
                <Td>{student.user.fullName}</Td>
                <Td>{student.rollNo ?? '—'}</Td>
                <Td>{student.class?.name ?? '—'}</Td>
                <Td>{student.batch?.name ?? '—'}</Td>
                <Td>
                  <Badge tone={student.user.status === 'ACTIVE' ? 'success' : 'neutral'}>
                    {student.user.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                  </Badge>
                  {student.user.mustChangePassword ? (
                    <span className="ml-2">
                      <Badge tone="warning">Password reset pending</Badge>
                    </span>
                  ) : null}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {pageCount > 1 ? (
        <div className="text-ink-muted mt-4 flex items-center justify-between text-sm">
          <span>
            Page {page} of {pageCount} · {total} students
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

      {importOpen ? <StudentImportDialog onClose={() => setImportOpen(false)} /> : null}
    </>
  );
}
