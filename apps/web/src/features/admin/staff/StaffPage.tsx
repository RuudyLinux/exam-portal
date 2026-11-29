import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { KeyRound, Users } from 'lucide-react';
import { Badge, Button, DataTable, PageHeader, type Column } from '../../../components/ui';
import { staff, type StaffRow } from '../../../lib/endpoints';
import { StaffPermissionsDialog } from './StaffPermissionsDialog';

export function StaffPage() {
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [search, setSearch] = useState('');

  const query = useQuery({
    queryKey: ['staff'],
    queryFn: () => staff.list({ page: 1, limit: 100 }),
  });

  const needle = search.trim().toLowerCase();
  const rows = query.data?.data.filter(
    (m) =>
      !needle ||
      m.user.fullName.toLowerCase().includes(needle) ||
      m.employeeCode.toLowerCase().includes(needle) ||
      (m.department ?? '').toLowerCase().includes(needle),
  );

  const columns: Column<StaffRow>[] = [
    {
      key: 'name',
      header: 'Staff member',
      cell: (m) => (
        <div className="flex items-center gap-3">
          <span className="bg-brand-subtle text-brand inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold">
            {m.user.fullName.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="text-ink truncate font-medium">{m.user.fullName}</p>
            <p className="text-ink-subtle font-mono text-xs">{m.employeeCode}</p>
          </div>
        </div>
      ),
    },
    { key: 'dept', header: 'Department', cell: (m) => m.department ?? '—' },
    { key: 'subjects', header: 'Subjects', cell: (m) => m.subjectAssignments.length },
    { key: 'batches', header: 'Batches', cell: (m) => m.batchAssignments.length },
    {
      key: 'status',
      header: 'Status',
      cell: (m) => (
        <Badge tone={m.user.status === 'ACTIVE' ? 'success' : 'neutral'}>
          {m.user.status === 'ACTIVE' ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      className: 'text-right',
      cell: (m) => (
        <Button
          variant="secondary"
          size="sm"
          icon={<KeyRound className="h-3.5 w-3.5" />}
          onClick={() => setEditing(m)}
        >
          Manage
        </Button>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Staff"
        description="Teachers and invigilators. Permissions are granted per person and still apply only within their assigned subjects and batches."
      />

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(m) => m.id}
        loading={query.isLoading}
        error={query.isError ? 'Could not load staff. Check the server connection.' : null}
        search={{ value: search, onChange: setSearch, placeholder: 'Name, code or department' }}
        empty={{
          icon: <Users className="h-6 w-6" />,
          title: needle ? 'No staff match that search' : 'No staff accounts yet',
          hint: needle ? undefined : 'Create one to delegate exam work.',
        }}
      />

      {editing ? (
        <StaffPermissionsDialog staffMember={editing} onClose={() => setEditing(null)} />
      ) : null}
    </>
  );
}
