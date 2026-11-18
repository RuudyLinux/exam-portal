import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, PageHeader, Table, Td, Th } from '../../../components/ui';
import { staff, type StaffRow } from '../../../lib/endpoints';
import { StaffPermissionsDialog } from './StaffPermissionsDialog';

export function StaffPage() {
  const [editing, setEditing] = useState<StaffRow | null>(null);

  const query = useQuery({
    queryKey: ['staff'],
    queryFn: () => staff.list({ page: 1, limit: 100 }),
  });

  return (
    <>
      <PageHeader
        title="Staff"
        description="Teachers and invigilators. Permissions are granted per person and still apply only within their assigned subjects and batches."
      />

      <Card>
        {query.isLoading ? (
          <EmptyState title="Loading staff…" />
        ) : query.isError ? (
          <EmptyState title="Could not load staff" hint="Check the server connection." />
        ) : (query.data?.meta.total ?? 0) === 0 ? (
          <EmptyState title="No staff accounts yet" hint="Create one to delegate exam work." />
        ) : (
          <Table
            head={
              <tr>
                <Th>Employee code</Th>
                <Th>Name</Th>
                <Th>Department</Th>
                <Th>Subjects</Th>
                <Th>Batches</Th>
                <Th>Status</Th>
                <Th>Permissions</Th>
              </tr>
            }
          >
            {query.data!.data.map((member) => (
              <tr key={member.id} className="hover:bg-surface-muted">
                <Td className="font-mono text-xs">{member.employeeCode}</Td>
                <Td>{member.user.fullName}</Td>
                <Td>{member.department ?? '—'}</Td>
                <Td>{member.subjectAssignments.length}</Td>
                <Td>{member.batchAssignments.length}</Td>
                <Td>
                  <Badge tone={member.user.status === 'ACTIVE' ? 'success' : 'neutral'}>
                    {member.user.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                  </Badge>
                </Td>
                <Td>
                  <Button variant="secondary" size="sm" onClick={() => setEditing(member)}>
                    Manage
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {editing ? (
        <StaffPermissionsDialog staffMember={editing} onClose={() => setEditing(null)} />
      ) : null}
    </>
  );
}
