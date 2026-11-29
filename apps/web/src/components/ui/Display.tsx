import type { ReactNode } from 'react';
import type { ExamStatus } from '@exam/shared';
import { cn } from '../../lib/cn';

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('bg-surface-sunken animate-pulse rounded-md', className)} />;
}

const STATUS_STYLE: Record<ExamStatus, { label: string; className: string }> = {
  DRAFT: { label: 'Draft', className: 'bg-surface-sunken text-ink-muted' },
  READY_FOR_PUBLICATION: {
    label: 'Ready for publication',
    className: 'bg-warning-subtle text-warning',
  },
  PUBLISHED: { label: 'Published', className: 'bg-info-subtle text-info' },
  LIVE: { label: 'Live', className: 'bg-success-subtle text-success' },
  CLOSED: { label: 'Closed', className: 'bg-brand-subtle text-brand' },
  CANCELLED: { label: 'Cancelled', className: 'bg-danger-subtle text-danger' },
  REJECTED: { label: 'Rejected', className: 'bg-danger-subtle text-danger' },
};

export function StatusPill({ status }: { status: ExamStatus }) {
  const s = STATUS_STYLE[status];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold',
        s.className,
      )}
    >
      {status === 'LIVE' ? <span className="live-dot" aria-hidden="true" /> : null}
      {s.label}
    </span>
  );
}

/** Tiny trend line. Renders nothing for fewer than two points. */
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map((v, i) => `${(i / (values.length - 1)) * 100},${22 - ((v - min) / span) * 20}`)
    .join(' ');
  return (
    <svg
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={cn('h-6 w-full', className)}
    >
      <defs>
        <linearGradient id="spark-stroke" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="var(--color-brand)" />
          <stop offset="1" stopColor="var(--color-brand-2)" />
        </linearGradient>
      </defs>
      <polyline
        fill="none"
        stroke="url(#spark-stroke)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        points={points}
      />
    </svg>
  );
}

export function IconBadge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'bg-brand-subtle text-brand inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
        className,
      )}
    >
      {children}
    </span>
  );
}
