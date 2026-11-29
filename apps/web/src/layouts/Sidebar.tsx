import { useQuery } from '@tanstack/react-query';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { cn } from '../lib/cn';
import { monitoring } from '../lib/endpoints';
import { hasPermission, useSession } from '../features/auth/useAuth';
import { usePendingPublicationCount } from '../features/exams/PublicationQueuePage';
import { PORTAL_LABEL, type NavGroup, type NavItem, type Portal } from './nav';

/** Live exams, for the Monitoring badge. Only queried for users who can monitor. */
export function useLiveExamCount(): number {
  const { user } = useSession();
  const enabled = hasPermission(user, 'exam.monitor');
  const q = useQuery({
    queryKey: ['monitor-live'],
    queryFn: monitoring.live,
    enabled,
    staleTime: 30_000,
  });
  return enabled ? (q.data ?? []).filter((e) => e.status === 'LIVE').length : 0;
}

export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'bg-brand-gradient shadow-brand/30 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-white shadow-md',
        className,
      )}
    >
      <svg
        viewBox="0 0 24 24"
        className="h-4 w-4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
      >
        <path d="M4 7l8-4 8 4-8 4-8-4z" strokeLinejoin="round" />
        <path d="M4 12l8 4 8-4M4 17l8 4 8-4" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

export function Brand({ portal, collapsed }: { portal: Portal; collapsed?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <LogoMark />
      {collapsed ? null : (
        <div className="min-w-0 leading-tight">
          <p className="font-display text-ink text-sm font-extrabold">Exam Portal</p>
          <p className="text-ink-subtle text-[11px] font-medium">{PORTAL_LABEL[portal]}</p>
        </div>
      )}
    </div>
  );
}

function NavRow({
  item,
  collapsed,
  liveCount,
  pendingCount,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  liveCount: number;
  pendingCount: number;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const showBadge = item.badge === 'liveCount' && liveCount > 0;
  const showPending = item.badge === 'pendingCount' && pendingCount > 0;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          'group rounded-control relative flex items-center gap-3 px-3 py-2 text-sm font-medium transition-colors duration-150',
          collapsed && 'justify-center px-0',
          isActive
            ? 'bg-brand-subtle text-brand'
            : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive ? (
            <span className="bg-brand-gradient absolute top-1.5 bottom-1.5 left-0 w-1 rounded-r-full" />
          ) : null}
          <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
          {collapsed ? (
            <span className="sr-only">{item.label}</span>
          ) : (
            <span className="truncate">{item.label}</span>
          )}
          {showBadge && !collapsed ? (
            <span className="bg-success-subtle text-success ml-auto inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold">
              <span className="live-dot" aria-hidden="true" />
              {liveCount} live
            </span>
          ) : null}
          {showPending && !collapsed ? (
            <span className="bg-warning-subtle text-warning ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums">
              {pendingCount}
            </span>
          ) : null}
          {showPending && collapsed ? (
            <span
              className="bg-warning absolute top-1.5 right-2 h-2 w-2 rounded-full"
              aria-label={`${pendingCount} awaiting publication`}
            />
          ) : null}
          {showBadge && collapsed ? (
            <span className="live-dot absolute top-1.5 right-2" aria-label={`${liveCount} live`} />
          ) : null}
        </>
      )}
    </NavLink>
  );
}

export function NavList({
  groups,
  collapsed = false,
  onNavigate,
  label = 'Primary',
}: {
  groups: NavGroup[];
  collapsed?: boolean;
  onNavigate?: () => void;
  label?: string;
}) {
  const liveCount = useLiveExamCount();
  const { user } = useSession();
  const pendingCount = usePendingPublicationCount(
    user?.role === 'ADMIN' && hasPermission(user, 'exam.publish'),
  );
  return (
    <nav aria-label={label} className="flex flex-col gap-4">
      {groups.map((g) => (
        <div key={g.label || 'main'} className="flex flex-col gap-0.5">
          {g.label && !collapsed ? (
            <p className="text-ink-subtle px-3 pb-1 text-[11px] font-semibold tracking-wider uppercase">
              {g.label}
            </p>
          ) : null}
          {g.items.map((item) => (
            <NavRow
              key={item.to}
              item={item}
              collapsed={collapsed}
              liveCount={liveCount}
              pendingCount={pendingCount}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({
  portal,
  groups,
  collapsed,
  onToggle,
}: {
  portal: Portal;
  groups: NavGroup[];
  collapsed: boolean;
  onToggle: () => void;
}) {
  return (
    <aside
      className={cn(
        'border-border bg-surface sticky top-0 hidden h-dvh shrink-0 flex-col border-r transition-[width] duration-200 lg:flex',
        collapsed ? 'w-[72px]' : 'w-64',
      )}
    >
      <div className={cn('flex h-16 items-center px-4', collapsed && 'justify-center px-0')}>
        <Brand portal={portal} collapsed={collapsed} />
      </div>
      <div className="flex-1 overflow-y-auto px-3 pt-2 pb-4">
        <NavList groups={groups} collapsed={collapsed} />
      </div>
      <div className="border-border border-t p-3">
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="text-ink-subtle hover:bg-surface-sunken hover:text-ink rounded-control flex w-full items-center justify-center gap-2 py-2 text-xs font-medium"
        >
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
          {collapsed ? null : 'Collapse'}
        </button>
      </div>
    </aside>
  );
}
