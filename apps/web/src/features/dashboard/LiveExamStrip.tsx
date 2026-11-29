import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Clock, Users, WifiOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { monitoring } from '../../lib/endpoints';
import { formatCountdown, useNow } from '../../lib/countdown';
import { hasPermission, useSession } from '../auth/useAuth';

/** One card per exam running right now. Renders nothing if none are. */
export function LiveExamStrip({ base }: { base: '/admin' | '/staff' }) {
  const { user } = useSession();
  const enabled = hasPermission(user, 'exam.monitor');
  const q = useQuery({
    queryKey: ['monitor-live'],
    queryFn: monitoring.live,
    enabled,
    refetchInterval: 10_000,
  });
  const now = useNow();
  const rows = (q.data ?? []).filter((e) => e.status === 'LIVE');
  if (!enabled || rows.length === 0) return null;

  return (
    <section aria-label="Live now" className="mb-6 grid gap-4 md:grid-cols-2">
      {rows.map((e) => {
        const started = e.total - e.notStarted;
        const pct = e.total ? Math.round((started / e.total) * 100) : 0;
        return (
          <Link
            key={e.id}
            to={`${base}/exams/${e.id}/monitor`}
            className="group bg-surface border-border rounded-card shadow-card hover:border-success/40 relative overflow-hidden border p-5 transition-[border-color,box-shadow] duration-150 hover:shadow-lg"
          >
            <span className="bg-success absolute inset-y-0 left-0 w-1" aria-hidden="true" />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="bg-success-subtle text-success inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase">
                  <span className="live-dot" aria-hidden="true" />
                  Live
                </span>
                <p className="font-display text-ink mt-2 truncate text-lg font-bold">{e.name}</p>
              </div>
              <ArrowUpRight className="text-ink-subtle group-hover:text-success h-5 w-5 shrink-0 transition-colors" />
            </div>
            <div className="text-ink-muted mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-4 w-4" />
                {started} of {e.total} started
              </span>
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <Clock className="h-4 w-4" />
                {formatCountdown(new Date(e.windowEnd).getTime() - now)} left
              </span>
              {e.disconnected > 0 ? (
                <span className="text-warning inline-flex items-center gap-1.5">
                  <WifiOff className="h-4 w-4" />
                  {e.disconnected} disconnected
                </span>
              ) : null}
            </div>
            <div className="bg-surface-sunken mt-4 h-1.5 overflow-hidden rounded-full">
              <div className="bg-success h-full rounded-full" style={{ width: `${pct}%` }} />
            </div>
          </Link>
        );
      })}
    </section>
  );
}
