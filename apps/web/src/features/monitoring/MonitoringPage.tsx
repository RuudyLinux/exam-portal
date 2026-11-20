import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from '../../components/ui';
import { monitoring } from '../../lib/endpoints';
import { formatWindow, useExamBase } from '../exams/ExamsPage';

/** Exams open or running now; choose one to watch. */
export function MonitoringPage() {
  const base = useExamBase().replace('/exams', '/monitoring');
  const q = useQuery({
    queryKey: ['monitor-live'],
    queryFn: monitoring.live,
    refetchInterval: 10_000,
  });
  const rows = q.data ?? [];

  return (
    <>
      <PageHeader title="Live monitoring" description="Examinations open or about to open." />
      <Card>
        {q.isLoading ? (
          <EmptyState title="Loading…" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="Nothing is running"
            hint="An exam appears here shortly before its window opens."
          />
        ) : (
          <Table
            head={
              <tr>
                <Th>Exam</Th>
                <Th>Window</Th>
                <Th>Sitting</Th>
                <Th>Disconnected</Th>
                <Th>Finished</Th>
                <Th>On roster</Th>
              </tr>
            }
          >
            {rows.map((e) => (
              <tr key={e.id} className="hover:bg-surface-muted">
                <Td>
                  <Link className="text-brand font-medium underline" to={`${base}/${e.id}`}>
                    {e.name}
                  </Link>
                  <span className="ml-2">
                    <Badge tone={e.status === 'LIVE' ? 'success' : 'info'}>
                      {e.status === 'LIVE' ? 'Live' : 'Opens soon'}
                    </Badge>
                  </span>
                </Td>
                <Td className="text-xs">{formatWindow(e.windowStart, e.windowEnd)}</Td>
                <Td className="tabular-nums">{e.connected + e.disconnected}</Td>
                <Td className="tabular-nums">
                  {e.disconnected ? <Badge tone="danger">{e.disconnected}</Badge> : '—'}
                </Td>
                <Td className="tabular-nums">{e.finished}</Td>
                <Td className="tabular-nums">{e.total}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
