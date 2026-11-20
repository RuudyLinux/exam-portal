import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from '../../components/ui';
import { exams } from '../../lib/endpoints';
import { STATUS_TONE, formatWindow, titleCase, useExamBase } from '../exams/ExamsPage';

/** The exams that can have results: anything past draft. */
export function ResultsPage() {
  const base = useExamBase().replace('/exams', '/results');
  const list = useQuery({
    queryKey: ['exams', 'for-results'],
    queryFn: () => exams.list({ limit: 100 }),
  });
  const rows = (list.data?.data ?? []).filter(
    (e) => e.status !== 'DRAFT' && e.status !== 'CANCELLED',
  );

  return (
    <>
      <PageHeader
        title="Results"
        description="Scores, rankings and release for each examination."
      />
      <Card>
        {list.isLoading ? (
          <EmptyState title="Loading…" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No results yet"
            hint="Results appear here once an exam has been published."
          />
        ) : (
          <Table
            head={
              <tr>
                <Th>Exam</Th>
                <Th>Window</Th>
                <Th>Students</Th>
                <Th>Status</Th>
              </tr>
            }
          >
            {rows.map((e) => (
              <tr key={e.id} className="hover:bg-surface-muted">
                <Td>
                  <Link className="text-brand font-medium underline" to={`${base}/${e.id}`}>
                    {e.name}
                  </Link>
                </Td>
                <Td className="text-xs">{formatWindow(e.windowStart, e.windowEnd)}</Td>
                <Td className="tabular-nums">{e._count.eligibleStudents}</Td>
                <Td>
                  <Badge tone={STATUS_TONE[e.status]}>{titleCase(e.status)}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
