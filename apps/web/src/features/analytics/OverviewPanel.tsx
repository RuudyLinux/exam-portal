import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Card, CardHeader, EmptyState, StatCard } from '../../components/ui';
import { analytics } from '../../lib/endpoints';
import { Meter } from './charts';

/** Dashboard figures: how much there is, and how the last few exams went. */
export function OverviewPanel({ base }: { base: '/admin' | '/staff' }) {
  const q = useQuery({ queryKey: ['analytics', 'overview'], queryFn: analytics.overview });
  const o = q.data;
  const exams = o?.exams ?? {};

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Sitting now" value={o?.sittingNow ?? '—'} />
        <StatCard label="Live exams" value={o ? (exams.LIVE ?? 0) : '—'} />
        <StatCard
          label="Scheduled"
          value={o ? (exams.PUBLISHED ?? 0) : '—'}
          hint={o ? `${exams.DRAFT ?? 0} in draft` : undefined}
        />
        <StatCard label="Closed" value={o ? (exams.CLOSED ?? 0) : '—'} />
      </div>

      <Card>
        <CardHeader title="Recent exams" />
        {q.isLoading ? (
          <EmptyState title="Loading…" />
        ) : !o || o.trend.length === 0 ? (
          <EmptyState
            title="No exams have run yet"
            hint="Averages appear here after the first one."
          />
        ) : (
          <ul className="flex flex-col gap-3 p-5">
            {o.trend.map((t) => (
              <li key={t.examId}>
                <Meter
                  label={t.name}
                  pct={t.avgPercentage}
                  right={`${t.avgPercentage ?? '—'}% avg · ${t.completed}/${t.eligible} finished`}
                />
                <Link
                  className="text-brand text-xs underline"
                  to={`${base}/results/${t.examId}/analytics`}
                >
                  Open analytics
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
