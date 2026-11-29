import { useQuery } from '@tanstack/react-query';
import {
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  CornerUpLeft,
  FileCheck2,
  ShieldAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Card, CardHeader, Skeleton } from '../../components/ui';
import { exams, securityEvents } from '../../lib/endpoints';
import { hasPermission, useSession } from '../auth/useAuth';

const SOON_MS = 48 * 3_600_000;

interface Item {
  key: string;
  icon: ReactNode;
  title: string;
  detail: string;
  to: string;
  tone: 'warning' | 'danger';
}

function relative(iso: string): string {
  const hours = Math.round((new Date(iso).getTime() - Date.now()) / 3_600_000);
  if (hours <= 0) return 'opens now';
  return hours < 24 ? `opens in ${hours}h` : `opens in ${Math.round(hours / 24)}d`;
}

/**
 * Only things the dashboard can see from data it already loads: drafts about
 * to open, and security events nobody has reviewed. Nothing is invented.
 */
export function NeedsAttention({ base }: { base: '/admin' | '/staff' }) {
  const { user } = useSession();
  const canExams = hasPermission(user, 'exam.view');
  const canSecurity = hasPermission(user, 'security.view');
  const canPublish = user?.role === 'ADMIN' && hasPermission(user, 'exam.publish');

  const drafts = useQuery({
    queryKey: ['exams', 'drafts-attention'],
    queryFn: () => exams.list({ page: 1, limit: 50, status: 'DRAFT' }),
    enabled: canExams,
  });
  const events = useQuery({
    queryKey: ['security-events', 'unreviewed-count'],
    queryFn: () => securityEvents.list({ page: 1, limit: 1, reviewed: 'false' }),
    enabled: canSecurity,
    refetchInterval: 30_000,
  });

  const items: Item[] = [];
  const now = Date.now();
  for (const e of drafts.data?.data ?? []) {
    // Returned or invalidated work goes to its author (staff see only their own scope).
    const mine = user?.role === 'STAFF' || e.createdBy?.id === user?.id;
    const decision = e.latestDecision?.outcome;
    if (mine && e.status === 'DRAFT' && (decision === 'RETURNED' || decision === 'INVALIDATED')) {
      items.push({
        key: `returned-${e.id}`,
        icon: <CornerUpLeft className="h-4 w-4" />,
        title:
          decision === 'RETURNED'
            ? `${e.name} was returned for changes`
            : `${e.name} must be resubmitted`,
        detail:
          decision === 'RETURNED'
            ? `By ${e.latestDecision?.decidedBy?.fullName ?? 'an administrator'} — read the feedback, then resubmit`
            : 'It changed after it was submitted',
        to: `${base}/exams/${e.id}/overview`,
        tone: 'warning',
      });
      continue;
    }
    const start = new Date(e.windowStart).getTime();
    if (e.status === 'DRAFT' && start - now < SOON_MS) {
      items.push({
        key: `draft-${e.id}`,
        icon: <CalendarClock className="h-4 w-4" />,
        title: `${e.name} is still a draft`,
        detail: `${relative(e.windowStart)} — publish it or move the window`,
        to: `${base}/exams/${e.id}/overview`,
        tone: 'warning',
      });
    }
  }
  const pending = useQuery({
    queryKey: ['exams', 'publication-queue', 'count'],
    queryFn: () => exams.list({ status: 'READY_FOR_PUBLICATION', page: 1, limit: 1 }),
    enabled: canPublish,
    staleTime: 30_000,
  });
  const awaiting = canPublish ? (pending.data?.meta.total ?? 0) : 0;
  if (awaiting > 0) {
    items.unshift({
      key: 'publication',
      icon: <FileCheck2 className="h-4 w-4" />,
      title: `${awaiting} ${awaiting === 1 ? 'exam' : 'exams'} awaiting publication`,
      detail: 'Submitted by staff for your review',
      to: '/admin/publication-queue',
      tone: 'warning',
    });
  }

  const unreviewed = events.data?.meta.total ?? 0;
  if (unreviewed > 0) {
    items.push({
      key: 'security',
      icon: <ShieldAlert className="h-4 w-4" />,
      title: `${unreviewed} security ${unreviewed === 1 ? 'event' : 'events'} to review`,
      detail: 'Flagged during exams and not yet looked at',
      to: `${base}/security`,
      tone: 'danger',
    });
  }

  const loading =
    (canExams && drafts.isLoading) ||
    (canSecurity && events.isLoading) ||
    (canPublish && pending.isLoading);

  return (
    <Card>
      <CardHeader title="Needs attention" />
      {loading ? (
        <div className="flex flex-col gap-3 p-5">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-2/3" />
        </div>
      ) : items.length === 0 ? (
        <div className="flex items-center gap-3 p-5">
          <span className="bg-success-subtle text-success inline-flex h-9 w-9 items-center justify-center rounded-full">
            <CheckCircle2 className="h-5 w-5" />
          </span>
          <div>
            <p className="text-ink text-sm font-semibold">All clear</p>
            <p className="text-ink-subtle text-sm">Nothing is waiting on you right now.</p>
          </div>
        </div>
      ) : (
        <ul className="divide-border divide-y">
          {items.map((i) => (
            <li key={i.key}>
              <Link
                to={i.to}
                className="hover:bg-surface-muted flex items-center gap-3 px-5 py-3.5 transition-colors duration-150"
              >
                <span
                  className={
                    i.tone === 'danger'
                      ? 'bg-danger-subtle text-danger inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg'
                      : 'bg-warning-subtle text-warning inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg'
                  }
                >
                  {i.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="text-ink block truncate text-sm font-semibold">{i.title}</span>
                  <span className="text-ink-subtle block truncate text-xs">{i.detail}</span>
                </span>
                <ChevronRight className="text-ink-subtle h-4 w-4 shrink-0" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
