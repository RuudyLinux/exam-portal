import { useQuery } from '@tanstack/react-query';
import { Activity, ArrowUpRight, CalendarClock, Users, WifiOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card, EmptyState, PageHeader, Skeleton } from '../../components/ui';
import { monitoring, type LiveExamRow } from '../../lib/endpoints';
import { cn } from '../../lib/cn';
import { formatWindow, useExamBase } from '../exams/ExamsPage';

/** Exams open or running now; choose one to watch. */
export function MonitoringPage() {
  const base = useExamBase();
  const q = useQuery({
    queryKey: ['monitor-live'],
    queryFn: monitoring.live,
    refetchInterval: 10_000,
  });
  const rows = q.data ?? [];

  return (
    <>
      <PageHeader title="Live monitoring" description="Examinations open or about to open." />
      {q.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Activity className="h-6 w-6" />}
            title="Nothing is running"
            hint="An exam appears here shortly before its window opens."
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {rows.map((e) => (
            <ExamTile key={e.id} exam={e} to={`${base}/${e.id}/monitor`} />
          ))}
        </div>
      )}
    </>
  );
}

function ExamTile({ exam: e, to }: { exam: LiveExamRow; to: string }) {
  const live = e.status === 'LIVE';
  const sitting = e.connected + e.disconnected;
  const pct = (n: number) => (e.total ? `${(n / e.total) * 100}%` : '0%');
  return (
    <Card className="group hover:border-brand/30 relative overflow-hidden p-5 transition-[border-color,box-shadow] duration-150 hover:shadow-lg">
      <span
        aria-hidden="true"
        className={cn('absolute inset-y-0 left-0 w-1', live ? 'bg-success' : 'bg-info')}
      />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase',
              live ? 'bg-success-subtle text-success' : 'bg-info-subtle text-info',
            )}
          >
            {live ? (
              <span className="live-dot" aria-hidden="true" />
            ) : (
              <CalendarClock className="h-3 w-3" />
            )}
            {live ? 'Live' : 'Opens soon'}
          </span>
          <h2 className="mt-2 truncate text-lg font-bold">
            {/* The whole card is clickable via this link's overlay. */}
            <Link to={to} className="text-ink after:absolute after:inset-0">
              {e.name}
            </Link>
          </h2>
          <p className="text-ink-subtle mt-0.5 text-xs">
            {formatWindow(e.windowStart, e.windowEnd)}
          </p>
        </div>
        <ArrowUpRight className="text-ink-subtle group-hover:text-brand h-5 w-5 shrink-0 transition-colors" />
      </div>

      <dl className="mt-4 grid grid-cols-4 gap-2 text-center">
        {[
          ['Sitting', sitting, 'text-ink'],
          ['Disconnected', e.disconnected, e.disconnected ? 'text-danger' : 'text-ink'],
          ['Finished', e.finished, 'text-ink'],
          ['On roster', e.total, 'text-ink'],
        ].map(([label, value, tone]) => (
          <div key={String(label)} className="bg-surface-muted rounded-lg px-2 py-2">
            <dd className={cn('font-display text-lg font-bold tabular-nums', String(tone))}>
              {value}
            </dd>
            <dt className="text-ink-subtle text-[11px]">{label}</dt>
          </div>
        ))}
      </dl>

      <div
        className="bg-surface-sunken mt-4 flex h-1.5 overflow-hidden rounded-full"
        aria-hidden="true"
      >
        <span className="bg-success" style={{ width: pct(e.connected) }} />
        <span className="bg-danger" style={{ width: pct(e.disconnected) }} />
        <span className="bg-brand" style={{ width: pct(e.finished) }} />
      </div>
      <p className="text-ink-subtle mt-2 flex items-center gap-3 text-[11px]">
        <span className="inline-flex items-center gap-1">
          <Users className="h-3 w-3" /> {e.notStarted} not started
        </span>
        {e.disconnected ? (
          <span className="text-danger inline-flex items-center gap-1">
            <WifiOff className="h-3 w-3" /> needs a look
          </span>
        ) : null}
      </p>
    </Card>
  );
}
