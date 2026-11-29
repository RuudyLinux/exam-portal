import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  SelectField,
  StatCard,
  Table,
  Td,
  TextField,
  Th,
} from '../../components/ui';
import { ApiError } from '../../lib/api';
import { monitoring, type RosterRow } from '../../lib/endpoints';
import { hasPermission, useSession } from '../auth/useAuth';
import { SessionDrawer } from './SessionDrawer';
import { summarizeRows, visibleRows } from './monitorFeed';
import { useMonitorFeed } from './useMonitorFeed';

export const STATUS: Record<
  string,
  { label: string; tone: 'success' | 'danger' | 'neutral' | 'info' | 'warning' }
> = {
  NOT_STARTED: { label: 'Not started', tone: 'neutral' },
  CONNECTED: { label: 'Connected', tone: 'success' },
  DISCONNECTED: { label: 'Disconnected', tone: 'danger' },
  SUBMITTED: { label: 'Submitted', tone: 'info' },
  AUTO_SUBMITTED: { label: 'Time up', tone: 'info' },
  TERMINATED: { label: 'Terminated', tone: 'warning' },
  ABANDONED: { label: 'Abandoned', tone: 'neutral' },
};

const FILTERS: [string, string][] = [
  ['', 'All'],
  ['ACTIVE', 'Sitting'],
  ['DISCONNECTED', 'Disconnected'],
  ['NOT_STARTED', 'Not started'],
  ['SUBMITTED', 'Submitted'],
];

export function ExamMonitorPage({
  examId: examIdProp,
  embedded = false,
}: { examId?: string; embedded?: boolean } = {}) {
  const params = useParams<{ examId: string }>();
  const examId = examIdProp ?? params.examId;
  const { user } = useSession();
  const feed = useMonitorFeed(examId!);
  const [status, setStatus] = useState('');
  const [batch, setBatch] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [text, setText] = useState('');

  const all = useMemo(() => Object.values(feed.rows), [feed.rows]);
  const summary = useMemo(() => summarizeRows(all), [all]);
  const rows = useMemo(() => visibleRows(all, { status, batch, q }), [all, status, batch, q]);
  const batches = useMemo(
    () => [...new Set(all.map((r) => r.batch).filter((b): b is string => !!b))].sort(),
    [all],
  );

  const send = useMutation({
    mutationFn: () => monitoring.message(examId!, text),
    onSuccess: () => setText(''),
  });
  const sendError = send.error instanceof ApiError ? send.error.message : null;

  if (!feed.ready) return <EmptyState title="Loading the live roster…" />;

  return (
    <>
      <PageHeader
        level={embedded ? 2 : 1}
        title="Live monitoring"
        description="Everyone on this exam's roster, updated as it happens."
        action={
          <div className="flex items-center gap-3">
            <Badge tone={feed.live ? 'success' : 'warning'}>
              {feed.live ? 'Live' : 'Polling every 10 s'}
            </Badge>
            {embedded ? null : (
              <Link to="..">
                <Button variant="secondary">All live exams</Button>
              </Link>
            )}
          </div>
        }
      />

      <div className="flex flex-col gap-5">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <StatCard label="On roster" value={summary.total} />
          <StatCard label="Not started" value={summary.notStarted} />
          <StatCard label="Connected" value={summary.connected} />
          <StatCard
            label="Disconnected"
            value={summary.disconnected}
            hint={summary.disconnected ? 'Their exam continues' : undefined}
          />
          <StatCard label="Finished" value={summary.finished} />
        </div>

        {feed.alerts.length > 0 ? (
          <Card>
            <CardHeader title="Recent alerts" />
            <ul className="divide-border max-h-40 divide-y overflow-y-auto text-sm">
              {feed.alerts.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-5 py-2">
                  <Badge tone={a.severity === 'CRITICAL' ? 'danger' : 'warning'}>
                    {a.severity === 'CRITICAL' ? 'Critical' : 'Warning'}
                  </Badge>
                  <span className="text-ink">
                    {a.name ?? 'Unknown'}{' '}
                    <span className="text-ink-subtle font-mono text-xs">{a.studentCode}</span>
                  </span>
                  <span className="text-ink-muted">{a.type.replace(/_/g, ' ').toLowerCase()}</span>
                  <span className="text-ink-subtle ml-auto text-xs">
                    {new Date(a.at).toLocaleTimeString()}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <TextField
            label="Search"
            placeholder="Name or student ID"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <SelectField label="Batch" value={batch} onChange={(e) => setBatch(e.target.value)}>
            <option value="">All batches</option>
            {batches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </SelectField>
          <div className="sm:col-span-2">
            <p className="text-ink mb-1.5 text-sm font-medium">Show</p>
            <div className="flex flex-wrap gap-2">
              {FILTERS.map(([value, label]) => (
                <Button
                  key={value}
                  size="sm"
                  variant={status === value ? 'primary' : 'secondary'}
                  aria-pressed={status === value}
                  onClick={() => setStatus(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>
        </div>

        <Card>
          {rows.length === 0 ? (
            <EmptyState title="Nobody matches" hint="Change the filters above." />
          ) : (
            <Table
              head={
                <tr>
                  <Th>Student</Th>
                  <Th>Batch</Th>
                  <Th>Status</Th>
                  <Th>Progress</Th>
                  <Th>Events</Th>
                  <Th>Machine</Th>
                </tr>
              }
            >
              {rows.map((r) => (
                <Row
                  key={r.studentId}
                  row={r}
                  onOpen={() => r.sessionId && setOpenId(r.sessionId)}
                />
              ))}
            </Table>
          )}
        </Card>

        {hasPermission(user, 'exam.monitor') && user?.role === 'ADMIN' ? (
          <Card>
            <CardHeader title="Message every student" />
            <div className="flex flex-col gap-3 p-5">
              <div className="flex max-w-2xl items-end gap-2">
                <div className="flex-1">
                  <TextField
                    label="Message"
                    maxLength={300}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    hint="Appears on every sitting student's screen"
                  />
                </div>
                <Button
                  loading={send.isPending}
                  disabled={!text.trim()}
                  onClick={() => send.mutate()}
                >
                  Send
                </Button>
              </div>
              {sendError ? <Alert tone="danger">{sendError}</Alert> : null}
              {send.isSuccess ? <Alert tone="success">Sent.</Alert> : null}
            </div>
          </Card>
        ) : null}
      </div>

      {openId ? <SessionDrawer sessionId={openId} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function Row({ row: r, onOpen }: { row: RosterRow; onOpen: () => void }) {
  const s = STATUS[r.status] ?? { label: r.status, tone: 'neutral' as const };
  const pct = r.total ? Math.round((r.answered / r.total) * 100) : 0;
  return (
    <tr className={r.sessionId ? 'hover:bg-surface-muted cursor-pointer' : ''} onClick={onOpen}>
      <Td>
        {r.sessionId ? (
          <button className="text-brand text-left underline" onClick={onOpen}>
            {r.name}
          </button>
        ) : (
          r.name
        )}
        <span className="text-ink-subtle block font-mono text-xs">{r.studentCode}</span>
      </Td>
      <Td>{r.batch ?? '—'}</Td>
      <Td>
        <Badge tone={s.tone}>{s.label}</Badge>
      </Td>
      <Td className="min-w-40">
        {r.total ? (
          <>
            <div className="bg-surface-sunken h-2 rounded" aria-hidden>
              <div className="bg-brand h-2 rounded" style={{ width: `${pct}%` }} />
            </div>
            <span className="text-ink-muted text-xs tabular-nums">
              {r.answered} of {r.total} answered{r.marked ? ` · ${r.marked} marked` : ''}
            </span>
          </>
        ) : (
          <span className="text-ink-subtle">—</span>
        )}
      </Td>
      <Td className="tabular-nums">
        {r.securityEvents ? (
          <Badge tone={r.securityEvents >= 5 ? 'danger' : 'warning'}>{r.securityEvents}</Badge>
        ) : (
          '—'
        )}
      </Td>
      <Td className="font-mono text-xs">{r.ip ?? '—'}</Td>
    </tr>
  );
}
