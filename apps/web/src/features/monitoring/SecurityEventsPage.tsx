import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  SelectField,
  Table,
  Td,
  TextField,
  Th,
} from '../../components/ui';
import { ApiError } from '../../lib/api';
import { securityEvents, type SecurityEventRow } from '../../lib/endpoints';
import { hasPermission, useSession } from '../auth/useAuth';

const SEVERITY = { INFO: 'neutral', WARNING: 'warning', CRITICAL: 'danger' } as const;
const OUTCOMES: [string, string][] = [
  ['DISMISSED', 'Nothing of concern'],
  ['NOTED', 'Worth noting'],
  ['ESCALATED', 'Escalate'],
];
const PAGE = 25;

/**
 * The review queue. Server-detected and browser-reported events are labelled
 * apart: the first is trustworthy, the second comes from a machine the student
 * controls. A review records what a person decided; it never changes an exam.
 */
export function SecurityEventsPage() {
  const { user } = useSession();
  const [severity, setSeverity] = useState('');
  const [reviewed, setReviewed] = useState('false');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<SecurityEventRow | null>(null);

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
  });
  const total = list.data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const canReview = hasPermission(user, 'security.review');

  return (
    <>
      <PageHeader
        title="Security events"
        description="Evidence recorded during examinations, for a person to judge."
      />
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <TextField
          label="Student"
          placeholder="Name or student ID"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
        <SelectField
          label="Severity"
          value={severity}
          onChange={(e) => {
            setSeverity(e.target.value);
            setPage(1);
          }}
        >
          <option value="">Any</option>
          <option value="CRITICAL">Critical</option>
          <option value="WARNING">Warning</option>
          <option value="INFO">Information</option>
        </SelectField>
        <SelectField
          label="Review"
          value={reviewed}
          onChange={(e) => {
            setReviewed(e.target.value);
            setPage(1);
          }}
        >
          <option value="false">Not yet reviewed</option>
          <option value="true">Reviewed</option>
          <option value="">All</option>
        </SelectField>
      </div>

      <Card>
        {list.isLoading ? (
          <EmptyState title="Loading…" />
        ) : total === 0 ? (
          <EmptyState title="No events" hint="Nothing matches these filters." />
        ) : (
          <Table
            head={
              <tr>
                <Th>Event</Th>
                <Th>Student</Th>
                <Th>Exam</Th>
                <Th>When</Th>
                <Th>Review</Th>
              </tr>
            }
          >
            {list.data!.data.map((e) => (
              <tr key={e.id} className="hover:bg-surface-muted">
                <Td>
                  <Badge tone={SEVERITY[e.severity]}>{e.severity.toLowerCase()}</Badge>{' '}
                  <span className="text-ink">{e.type.replace(/_/g, ' ').toLowerCase()}</span>
                  <span
                    className="text-ink-subtle block text-xs"
                    title={
                      e.source === 'SERVER'
                        ? 'Detected by the server'
                        : 'Reported by the student’s browser, which they control'
                    }
                  >
                    {e.source === 'SERVER' ? 'detected by the server' : 'reported by the browser'}
                  </span>
                </Td>
                <Td>
                  {e.student ? (
                    <>
                      {e.student.name}
                      <span className="text-ink-subtle block font-mono text-xs">
                        {e.student.code}
                      </span>
                    </>
                  ) : (
                    '—'
                  )}
                </Td>
                <Td className="text-xs">{e.exam?.name ?? '—'}</Td>
                <Td className="text-xs">{new Date(e.serverTs).toLocaleString()}</Td>
                <Td>
                  {e.review ? (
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
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {pages > 1 ? (
        <div className="text-ink-muted mt-4 flex items-center justify-between text-sm">
          <span>
            Page {page} of {pages} · {total} events
          </span>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= pages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}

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
      onClose();
    },
  });
  const error =
    run.error instanceof ApiError ? run.error.message : run.error ? 'Something went wrong.' : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Review event"
        className="rounded-card bg-surface w-full max-w-md p-5"
      >
        <h2 className="text-ink text-sm font-semibold">Review this event</h2>
        <p className="text-ink-muted mt-1 text-sm">
          {event.type.replace(/_/g, ' ').toLowerCase()}
          {event.student ? ` — ${event.student.name}` : ''}. Your decision is recorded with your
          name. It does not change the exam.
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
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={run.isPending} onClick={() => run.mutate()}>
            Record review
          </Button>
        </div>
      </div>
    </div>
  );
}
