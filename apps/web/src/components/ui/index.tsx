import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Sparkline } from './Display';

export { Button, type ButtonProps } from './Button';
export { TextField, SelectField, TextareaField, CheckboxField, Switch } from './Field';
export { Dialog, DialogFrame, type DialogProps } from './Dialog';
export { Drawer, type DrawerProps } from './Drawer';
export { Tabs, TabPanel, type TabItem } from './Tabs';
export { Menu, type MenuEntry, type MenuAction } from './Menu';
export { Tooltip } from './Tooltip';
export { Toaster, toast } from './Toast';
export {
  DataTable,
  Pagination,
  type Column,
  type DataTableProps,
  type PaginationState,
  type SortState,
} from './DataTable';
export { Skeleton, StatusPill, Sparkline, IconBadge } from './Display';
export { EmptyState } from './EmptyState';

export function Card({
  children,
  className = '',
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div
      id={id}
      className={cn('rounded-card border-border bg-surface shadow-card border', className)}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="border-border flex items-center justify-between gap-3 border-b px-5 py-3.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {icon ? <span className="text-brand">{icon}</span> : null}
        <div className="min-w-0">
          <h2 className="text-ink text-sm font-bold">{title}</h2>
          {description ? <p className="text-ink-subtle text-xs">{description}</p> : null}
        </div>
      </div>
      {action}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  trend,
  accent,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  icon?: ReactNode;
  trend?: number[];
  /** Colour the value with the brand colour. */
  accent?: boolean;
}) {
  return (
    <Card className="group relative overflow-hidden px-5 py-4">
      {icon ? (
        <span className="bg-brand-subtle text-brand absolute top-4 right-4 inline-flex h-8 w-8 items-center justify-center rounded-lg">
          {icon}
        </span>
      ) : null}
      <p className={cn('text-ink-muted text-sm font-medium', icon && 'pr-10')}>{label}</p>
      <p
        className={cn(
          'font-display mt-1 text-2xl font-extrabold tabular-nums',
          accent ? 'text-brand' : 'text-ink',
        )}
      >
        {value}
      </p>
      {trend ? <Sparkline values={trend} className="mt-2" /> : null}
      {hint ? <p className="text-ink-subtle mt-1 text-xs">{hint}</p> : null}
    </Card>
  );
}

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand';

const TONES: Record<Tone, string> = {
  neutral: 'bg-surface-sunken text-ink-muted',
  success: 'bg-success-subtle text-success',
  warning: 'bg-warning-subtle text-warning',
  danger: 'bg-danger-subtle text-danger',
  info: 'bg-info-subtle text-info',
  brand: 'bg-brand-subtle text-brand',
};

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function Alert({
  tone = 'info',
  title,
  children,
}: {
  tone?: Tone;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="alert"
      className={`rounded-card border border-current/10 px-4 py-3 text-sm ${TONES[tone]}`}
    >
      {title ? <p className="font-semibold">{title}</p> : null}
      <div>{children}</div>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  action,
  eyebrow,
  level = 1,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  eyebrow?: ReactNode;
  /** 2 when the page is hosted inside another page (e.g. an exam hub tab). */
  level?: 1 | 2;
}) {
  const Heading = level === 1 ? 'h1' : 'h2';
  return (
    <header
      className={cn(
        'flex flex-wrap items-start justify-between gap-4',
        level === 1 ? 'mb-6' : 'mb-4',
      )}
    >
      <div className="min-w-0">
        {eyebrow ? (
          <div className="text-brand mb-1 text-xs font-semibold tracking-wider uppercase">
            {eyebrow}
          </div>
        ) : null}
        <Heading
          className={cn(
            'text-ink font-extrabold tracking-tight',
            level === 1 ? 'text-2xl' : 'text-lg',
          )}
        >
          {title}
        </Heading>
        {description ? <p className="text-ink-muted mt-1 text-sm">{description}</p> : null}
      </div>
      {action}
    </header>
  );
}

export function Table({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-surface-muted text-ink-muted text-left text-xs font-semibold tracking-wide uppercase">
          {head}
        </thead>
        <tbody className="divide-border divide-y">{children}</tbody>
      </table>
    </div>
  );
}

export function Th({ children }: { children: ReactNode }) {
  return <th className="px-5 py-2.5 font-semibold">{children}</th>;
}

export function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <td className={`text-ink px-5 py-3 ${className}`}>{children}</td>;
}
