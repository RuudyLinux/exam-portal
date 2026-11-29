import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Activity, CalendarClock, CheckCircle2, MonitorPlay, TrendingUp } from 'lucide-react';
import { Card, CardHeader, EmptyState, Skeleton, StatCard } from '../../components/ui';
import { analytics } from '../../lib/endpoints';
import { Meter } from './charts';

/** Dashboard figures: how much there is, and how the last few exams went. */
export function OverviewPanel({ base }: { base: '/admin' | '/staff' }) {
  const q = useQuery({ queryKey: ['analytics', 'overview'], queryFn: analytics.overview });
  const o = q.data;
  const exams = o?.exams ?? {};

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-4 2xl:grid-cols-4">
        <StatCard
          label="Sitting now"
          value={o?.sittingNow ?? '—'}
          accent
          icon={<MonitorPlay className="h-4 w-4" />}
        />
        <StatCard
          label="Live exams"
          value={o ? (exams.LIVE ?? 0) : '—'}
          icon={<Activity className="h-4 w-4" />}
        />
        <StatCard
          label="Scheduled"
          value={o ? (exams.PUBLISHED ?? 0) : '—'}
          hint={o ? `${exams.DRAFT ?? 0} in draft` : undefined}
          icon={<CalendarClock className="h-4 w-4" />}
        />
        <StatCard
          label="Closed"
          value={o ? (exams.CLOSED ?? 0) : '—'}
          icon={<CheckCircle2 className="h-4 w-4" />}
        />
      </div>

      <Card>
        <CardHeader
          title="Recent exams"
          description="Average score and completion"
          icon={<TrendingUp className="h-4 w-4" />}
        />
        {q.isLoading ? (
          <div className="flex flex-col gap-4 p-5">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-3/4" />
          </div>
        ) : !o || o.trend.length === 0 ? (
          <EmptyState
            title="No exams have run yet"
            hint="Averages appear here after the first one."
          />
        ) : (
          <ul className="flex flex-col gap-4 p-5">
            {o.trend.map((t) => (
              <li key={t.examId}>
                <Meter
                  label={t.name}
                  pct={t.avgPercentage}
                  right={`${t.avgPercentage ?? '—'}% avg · ${t.completed}/${t.eligible} finished`}
                />
                <Link
                  className="text-brand mt-1 inline-block text-xs font-semibold hover:underline"
                  to={`${base}/exams/${t.examId}/analytics`}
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
