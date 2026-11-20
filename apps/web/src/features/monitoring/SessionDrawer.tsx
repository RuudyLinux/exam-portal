import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, CardHeader, TextField } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { monitoring } from '../../lib/endpoints';
import { hasPermission, useSession } from '../auth/useAuth';

const PALETTE: Record<string, string> = {
  NOT_VISITED: 'bg-[var(--color-palette-not-visited)]',
  NOT_ANSWERED: 'bg-[var(--color-palette-not-answered)] text-white',
  ANSWERED: 'bg-[var(--color-palette-answered)] text-white',
  MARKED: 'bg-[var(--color-palette-marked)] text-white rounded-full',
  ANSWERED_MARKED:
    'bg-[var(--color-palette-marked)] text-white rounded-full ring-2 ring-[var(--color-palette-answered)]',
};

const SEVERITY = { INFO: 'neutral', WARNING: 'warning', CRITICAL: 'danger' } as const;
const errText = (e: unknown): string | null =>
  e instanceof ApiError ? e.message : e ? 'Something went wrong.' : null;

type Action = 'force-submit' | 'terminate' | 'extra-time';

/**
 * One student's session for the invigilator: where they are in the paper, how
 * they are connected, the evidence, and the three things an invigilator can do.
 * Each action needs a reason, which is recorded with who did it.
 */
export function SessionDrawer({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const { user } = useSession();
  const queryClient = useQueryClient();
  const [action, setAction] = useState<Action | null>(null);
  const detail = useQuery({
    queryKey: ['monitor-session', sessionId],
    queryFn: () => monitoring.session(sessionId),
    refetchInterval: 5000,
  });
  const d = detail.data;
  const running = d?.status === 'IN_PROGRESS';
  const can = (code: string) => hasPermission(user, code);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Session details"
        className="bg-surface flex h-full w-full max-w-xl flex-col overflow-y-auto shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="border-border flex items-start justify-between border-b px-5 py-4">
          <div>
            <h2 className="text-ink text-base font-semibold">{d?.student.name ?? 'Loading…'}</h2>
            {d ? (
              <p className="text-ink-subtle text-xs">
                {d.student.code} · {d.student.batch ?? 'no batch'} · attempt {d.attemptNo}
              </p>
            ) : null}
          </div>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </header>

        {!d ? null : (
          <div className="flex flex-col gap-5 p-5">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Badge
                tone={
                  d.connection === 'DISCONNECTED'
                    ? 'danger'
                    : d.connection === 'CONNECTED'
                      ? 'success'
                      : 'neutral'
                }
              >
                {d.connection.replace('_', ' ').toLowerCase()}
              </Badge>
              {d.extraTimeMinutes ? (
                <Badge tone="info">+{d.extraTimeMinutes} min extra</Badge>
              ) : null}
              <span className="text-ink-muted">Ends {new Date(d.endsAt).toLocaleTimeString()}</span>
              {d.lastHeartbeatAt ? (
                <span className="text-ink-subtle">
                  Last seen {new Date(d.lastHeartbeatAt).toLocaleTimeString()}
                </span>
              ) : null}
            </div>

            {running ? (
              <div className="flex flex-wrap gap-2">
                {can('exam.extra_time') ? (
                  <Button variant="secondary" size="sm" onClick={() => setAction('extra-time')}>
                    Add time
                  </Button>
                ) : null}
                {can('exam.force_submit') ? (
                  <Button variant="secondary" size="sm" onClick={() => setAction('force-submit')}>
                    Submit their exam
                  </Button>
                ) : null}
                {can('exam.terminate') ? (
                  <Button variant="danger" size="sm" onClick={() => setAction('terminate')}>
                    Terminate
                  </Button>
                ) : null}
              </div>
            ) : (
              <Alert tone="info">
                This session has ended ({d.status.replace('_', ' ').toLowerCase()}).
              </Alert>
            )}

            <Card>
              <CardHeader title="Progress" />
              <div className="flex flex-wrap gap-1.5 p-4" aria-label="Question states">
                {d.progress.map((p) => (
                  <span
                    key={p.position}
                    title={`Q${p.position} · ${p.subject} · ${p.state.replace('_', ' ').toLowerCase()}`}
                    className={`flex h-8 w-8 items-center justify-center rounded text-xs font-semibold ${PALETTE[p.state] ?? ''}`}
                  >
                    {p.position}
                  </span>
                ))}
              </div>
              <p className="text-ink-subtle px-4 pb-3 text-xs">
                Shows how far they have got, never what they answered.
              </p>
            </Card>

            <Card>
              <CardHeader title="Machine" />
              <dl className="grid grid-cols-2 gap-3 p-4 text-sm">
                <div>
                  <dt className="text-ink-subtle text-xs uppercase">Address</dt>
                  <dd className="font-mono text-xs">{d.machine.ip ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-ink-subtle text-xs uppercase">Safe Exam Browser</dt>
                  <dd>{d.machine.sebVerified ? 'Verified' : 'Not verified'}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-ink-subtle text-xs uppercase">Browser</dt>
                  <dd className="text-ink-muted text-xs break-all">{d.machine.userAgent ?? '—'}</dd>
                </div>
              </dl>
            </Card>

            <Card>
              <CardHeader title={`Evidence (${d.events.length})`} />
              {d.events.length === 0 ? (
                <p className="text-ink-subtle p-4 text-sm">Nothing recorded.</p>
              ) : (
                <ul className="divide-border max-h-72 divide-y overflow-y-auto text-sm">
                  {d.events.map((e) => (
                    <li key={e.id} className="flex items-center gap-2 px-4 py-2">
                      <Badge tone={SEVERITY[e.severity]}>{e.severity.toLowerCase()}</Badge>
                      <span className="text-ink">{e.type.replace(/_/g, ' ').toLowerCase()}</span>
                      <span
                        className="text-ink-subtle text-xs"
                        title={
                          e.source === 'SERVER'
                            ? 'Detected by the server'
                            : 'Reported by the student’s browser, which they control'
                        }
                      >
                        {e.source === 'SERVER' ? 'server' : 'browser'}
                      </span>
                      <span className="text-ink-subtle ml-auto text-xs">
                        {new Date(e.serverTs).toLocaleTimeString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-ink-subtle px-4 pb-3 text-xs">
                Events are evidence for a person to judge. Nothing here has ended or penalized this
                exam.
              </p>
            </Card>
          </div>
        )}
      </aside>

      {action && d ? (
        <ActionDialog
          action={action}
          studentName={d.student.name}
          sessionId={sessionId}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            void queryClient.invalidateQueries({ queryKey: ['monitor-session', sessionId] });
          }}
        />
      ) : null}
    </div>
  );
}

const COPY: Record<Action, { title: string; body: string; confirm: string; danger: boolean }> = {
  'force-submit': {
    title: 'Submit this exam now?',
    body: 'Their answers so far are scored and the paper is locked. Their screen ends at once.',
    confirm: 'Submit their exam',
    danger: false,
  },
  terminate: {
    title: 'Terminate this exam?',
    body: 'The exam ends at once. It is scored for the record but takes no rank, and the student sees no result. Use this for misconduct.',
    confirm: 'Terminate',
    danger: true,
  },
  'extra-time': {
    title: 'Add time',
    body: 'Added to this student only, on top of any already granted.',
    confirm: 'Add time',
    danger: false,
  },
};

function ActionDialog({
  action,
  studentName,
  sessionId,
  onClose,
  onDone,
}: {
  action: Action;
  studentName: string;
  sessionId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('10');
  const copy = COPY[action];
  const run = useMutation({
    mutationFn: () =>
      action === 'extra-time'
        ? monitoring.extraTime(sessionId, Number(minutes), reason)
        : action === 'terminate'
          ? monitoring.terminate(sessionId, reason)
          : monitoring.forceSubmit(sessionId, reason),
    onSuccess: onDone,
  });
  const minutesOk =
    action !== 'extra-time' ||
    (Number.isInteger(Number(minutes)) && Number(minutes) >= 1 && Number(minutes) <= 180);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        className="rounded-card bg-surface w-full max-w-md p-5"
      >
        <h2 className="text-ink text-sm font-semibold">{copy.title}</h2>
        <p className="text-ink-muted mt-1 text-sm">
          <strong>{studentName}.</strong> {copy.body}
        </p>
        <div className="mt-4 flex flex-col gap-3">
          {action === 'extra-time' ? (
            <TextField
              label="Minutes"
              inputMode="numeric"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              hint="1 to 180"
            />
          ) : null}
          <TextField
            label="Reason (recorded with your name)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        {errText(run.error) ? (
          <div className="mt-3">
            <Alert tone="danger">{errText(run.error)}</Alert>
          </div>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={copy.danger ? 'danger' : 'primary'}
            loading={run.isPending}
            disabled={reason.trim().length < 5 || !minutesOk}
            onClick={() => run.mutate()}
          >
            {copy.confirm}
          </Button>
        </div>
      </div>
    </div>
  );
}
