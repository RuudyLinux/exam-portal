import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Monitor, Server, ShieldCheck } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  PageHeader,
  SelectField,
  TextField,
  toast,
  type Column,
} from '../../components/ui';
import { CONTROL } from '../../components/ui/Field';
import { ApiError } from '../../lib/api';
import { cn } from '../../lib/cn';
import { securityEvents, type SecurityEventRow } from '../../lib/endpoints';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { hasPermission, useSession } from '../auth/useAuth';

const SEVERITY = { INFO: 'neutral', WARNING: 'warning', CRITICAL: 'danger' } as const;
const OUTCOMES: [string, string][] = [
  ['DISMISSED', 'Nothing of concern'],
  ['NOTED', 'Worth noting'],
  ['ESCALATED', 'Escalate'],
];
const PAGE = 25;

function Filter({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(CONTROL, 'border-border h-9 w-auto min-w-36')}
    >
      {children}
    </select>
  );
}

/**
 * The review queue. Server-detected and browser-reported events are labelled
 * apart: the first is trustworthy, the second comes from a machine the student
 * controls. A review records what a person decided; it never changes an exam.
 */
export function SecurityEventsPage() {
  const { user } = useSession();
  const [severity, setSeverity] = useState('');
  const [reviewed, setReviewed] = useState('false');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<SecurityEventRow | null>(null);
  const q = useDebouncedValue(search.trim(), 300);

  const list = useQuery({
    queryKey: ['security-events', { severity, reviewed, q, page }],
    queryFn: () =>
      securityEvents.list({
        severity: severity || undefined,
        reviewed: reviewed || undefined,
        q: q || undefined,
        page,
        limit: PAGE,
      }),
    placeholderData: (prev) => prev,
  });
  const total = list.data?.meta.total ?? 0;
  const canReview = hasPermission(user, 'security.review');
  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setPage(1);
    };

  const columns: Column<SecurityEventRow>[] = [
    {
      key: 'event',
      header: 'Event',
      cell: (e) => (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={SEVERITY[e.severity]}>{e.severity.toLowerCase()}</Badge>
            <span className="text-ink font-medium">{e.type.replace(/_/g, ' ').toLowerCase()}</span>
          </div>
          <span
            className="text-ink-subtle mt-1 inline-flex items-center gap-1 text-xs"
            title={
              e.source === 'SERVER'
                ? 'Detected by the server'
                : 'Reported by the student’s browser, which they control'
            }
          >
            {e.source === 'SERVER' ? (
              <Server className="h-3 w-3" />
            ) : (
              <Monitor className="h-3 w-3" />
            )}
            {e.source === 'SERVER' ? 'detected by the server' : 'reported by the browser'}
          </span>
        </div>
      ),
    },
    {
      key: 'student',
      header: 'Student',
      cell: (e) =>
        e.student ? (
          <>
            {e.student.name}
            <span className="text-ink-subtle block font-mono text-xs">{e.student.code}</span>
          </>
        ) : (
          '—'
        ),
    },
    { key: 'exam', header: 'Exam', className: 'text-xs', cell: (e) => e.exam?.name ?? '—' },
    {
      key: 'when',
      header: 'When',
      className: 'text-xs whitespace-nowrap',
      cell: (e) => new Date(e.serverTs).toLocaleString(),
    },
    {
      key: 'review',
      header: 'Review',
      cell: (e) =>
        e.review ? (
          <span className="text-xs">
            <Badge tone="info">{e.review.outcome.toLowerCase()}</Badge>
            <span className="text-ink-subtle block">{e.review.by}</span>
          </span>
        ) : canReview ? (
          <Button variant="secondary" size="sm" onClick={() => setOpen(e)}>
            Review
          </Button>
        ) : (
          <span className="text-ink-subtle text-xs">Pending</span>
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Security events"
        description="Evidence recorded during examinations, for a person to judge."
      />

      <DataTable
        columns={columns}
        rows={list.data?.data}
        rowKey={(e) => e.id}
        loading={list.isLoading}
        error={list.isError ? 'Could not load events. Check the server connection.' : null}
        search={{ value: search, onChange: reset(setSearch), placeholder: 'Student name or ID' }}
        toolbar={
          <>
            <Filter label="Severity" value={severity} onChange={reset(setSeverity)}>
              <option value="">Any severity</option>
              <option value="CRITICAL">Critical</option>
              <option value="WARNING">Warning</option>
              <option value="INFO">Information</option>
            </Filter>
            <Filter label="Review" value={reviewed} onChange={reset(setReviewed)}>
              <option value="false">Not yet reviewed</option>
              <option value="true">Reviewed</option>
              <option value="">All</option>
            </Filter>
          </>
        }
        empty={{
          icon: <ShieldCheck className="h-6 w-6" />,
          title: 'No events',
          hint: 'Nothing matches these filters.',
        }}
        pagination={total > PAGE ? { page, limit: PAGE, total, onPageChange: setPage } : undefined}
      />

      {open ? <ReviewDialog event={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function ReviewDialog({ event, onClose }: { event: SecurityEventRow; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState('DISMISSED');
  const [note, setNote] = useState('');
  const run = useMutation({
    mutationFn: () => securityEvents.review(event.id, outcome, note),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['security-events'] });
      toast.success('Review recorded');
      onClose();
    },
  });
  const error =
    run.error instanceof ApiError ? run.error.message : run.error ? 'Something went wrong.' : null;

  return (
    <Dialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title="Review event"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={run.isPending} onClick={() => run.mutate()}>
            Record review
          </Button>
        </>
      }
    >
      <p className="text-ink-muted text-sm">
        {event.type.replace(/_/g, ' ').toLowerCase()}
        {event.student ? ` — ${event.student.name}` : ''}. Your decision is recorded with your name.
        It does not change the exam.
      </p>
      <div className="mt-4 flex flex-col gap-3">
        <SelectField label="Outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
          {OUTCOMES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={500}
        />
      </div>
      {error ? (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}
    </Dialog>
  );
}
