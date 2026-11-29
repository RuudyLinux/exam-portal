import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import type { RosterRow } from '../../lib/endpoints';
import { feedReducer, initialFeed, summarizeRows, visibleRows } from './monitorFeed';
import { ExamMonitorPage } from './ExamMonitorPage';
import { SessionDrawer } from './SessionDrawer';
import { SecurityEventsPage } from './SecurityEventsPage';
import { MonitoringPage } from './MonitoringPage';

const row = (n: number, over: Partial<RosterRow> = {}): RosterRow => ({
  studentId: String(n),
  studentCode: `S${String(n).padStart(3, '0')}`,
  name: `Student ${n}`,
  batch: n % 2 ? 'Batch A' : 'Batch B',
  sessionId: String(100 + n),
  attemptNo: 1,
  status: 'CONNECTED',
  total: 10,
  answered: n,
  marked: 0,
  visited: n,
  lastHeartbeatAt: null,
  securityEvents: 0,
  ip: `10.0.0.${n}`,
  startedAt: null,
  endsAt: null,
  sebVerified: false,
  ...over,
});

describe('feed reducer', () => {
  const start = feedReducer(initialFeed, { type: 'snapshot', rows: [row(1), row(2), row(3)] });

  it('a snapshot replaces everything, so polling heals a lost socket', () => {
    const next = feedReducer(start, { type: 'snapshot', rows: [row(9)] });
    expect(Object.keys(next.rows)).toEqual(['9']);
    expect(next.ready).toBe(true);
  });

  it('a delta changes only the rows it carries', () => {
    const next = feedReducer(start, { type: 'delta', rows: [row(2, { answered: 9 })] });
    expect(next.rows['2']!.answered).toBe(9);
    expect(next.rows['1']).toBe(start.rows['1']);
    expect(Object.keys(next.rows)).toHaveLength(3);
  });

  it('applies a disconnect straight away, only to a connected student, and only to the one named', () => {
    const next = feedReducer(start, { type: 'disconnected', sessionId: '102' });
    expect(next.rows['2']!.status).toBe('DISCONNECTED');
    expect(next.rows['1']!.status).toBe('CONNECTED');
    // Not applied to someone who has already finished, or to an unknown session.
    const done = feedReducer(start, { type: 'delta', rows: [row(1, { status: 'SUBMITTED' })] });
    expect(feedReducer(done, { type: 'disconnected', sessionId: '101' }).rows['1']!.status).toBe(
      'SUBMITTED',
    );
    expect(feedReducer(start, { type: 'disconnected', sessionId: '999' })).toBe(start);
  });

  it('keeps the newest alerts first, drops duplicates and caps the list', () => {
    let s = start;
    const alert = (id: string) => ({
      id,
      type: 'DEVTOOLS',
      severity: 'WARNING' as const,
      studentCode: 'S001',
      name: 'A',
      at: 't',
    });
    s = feedReducer(s, { type: 'alert', alert: alert('1') });
    s = feedReducer(s, { type: 'alert', alert: alert('1') });
    s = feedReducer(s, { type: 'alert', alert: alert('2') });
    expect(s.alerts.map((a) => a.id)).toEqual(['2', '1']);
    for (let i = 3; i < 100; i++) s = feedReducer(s, { type: 'alert', alert: alert(String(i)) });
    expect(s.alerts).toHaveLength(50);
    expect(s.alerts[0]!.id).toBe('99');
  });

  it('tracks whether the live socket is up', () => {
    expect(feedReducer(start, { type: 'live', live: true }).live).toBe(true);
  });
});

describe('summary and filters', () => {
  const rows = [
    row(1),
    row(2, { status: 'DISCONNECTED', securityEvents: 3 }),
    row(3, { status: 'NOT_STARTED', sessionId: null, total: 0, answered: 0 }),
    row(4, { status: 'SUBMITTED' }),
    row(5, { status: 'TERMINATED' }),
  ];

  it('counts each state, with terminated counted as finished', () => {
    expect(summarizeRows(rows)).toEqual({
      total: 5,
      notStarted: 1,
      connected: 1,
      disconnected: 1,
      finished: 2,
    });
  });

  it('puts students who need attention first', () => {
    const out = visibleRows(rows, { status: '', batch: '', q: '' });
    expect(out[0]!.status).toBe('DISCONNECTED');
  });

  it('filters by status, with "sitting" meaning connected or disconnected', () => {
    expect(
      visibleRows(rows, { status: 'ACTIVE', batch: '', q: '' })
        .map((r) => r.studentId)
        .sort(),
    ).toEqual(['1', '2']);
    expect(visibleRows(rows, { status: 'SUBMITTED', batch: '', q: '' })).toHaveLength(1);
  });

  it('filters by batch and by a name or ID search, case-insensitively', () => {
    expect(
      visibleRows(rows, { status: '', batch: 'Batch A', q: '' }).every(
        (r) => r.batch === 'Batch A',
      ),
    ).toBe(true);
    expect(visibleRows(rows, { status: '', batch: '', q: 'student 4' })).toHaveLength(1);
    expect(visibleRows(rows, { status: '', batch: '', q: 's002' })).toHaveLength(1);
    expect(visibleRows(rows, { status: '', batch: '', q: 'nobody' })).toHaveLength(0);
  });
});

// ── screens ─────────────────────────────────────────────────────────────────

const feedState = vi.hoisted(() => ({
  current: null as null | {
    rows: Record<string, unknown>;
    alerts: unknown[];
    live: boolean;
    ready: boolean;
  },
}));
vi.mock('./useMonitorFeed', () => ({ useMonitorFeed: () => feedState.current }));

const session = vi.fn();
const forceSubmit = vi.fn();
const terminate = vi.fn();
const extraTime = vi.fn();
const message = vi.fn();
const events = vi.fn();
const review = vi.fn();
const live = vi.fn();
let permissions: string[] = [];
let role: 'ADMIN' | 'STAFF' = 'ADMIN';

vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: { fullName: 'Inv', role, permissions } }),
  hasPermission: (u: { permissions: string[] } | null, c: string) =>
    u?.permissions.includes(c) ?? false,
}));
vi.mock('../../lib/endpoints', () => ({
  monitoring: {
    session: (...a: unknown[]) => session(...a),
    forceSubmit: (...a: unknown[]) => forceSubmit(...a),
    terminate: (...a: unknown[]) => terminate(...a),
    extraTime: (...a: unknown[]) => extraTime(...a),
    message: (...a: unknown[]) => message(...a),
    live: (...a: unknown[]) => live(...a),
  },
  securityEvents: {
    list: (...a: unknown[]) => events(...a),
    review: (...a: unknown[]) => review(...a),
  },
}));

function wrap(ui: React.ReactElement, path: string, route: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={ui} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const detail = (over: Record<string, unknown> = {}) => ({
  id: '102',
  exam: { id: '7', name: 'Mock' },
  student: { code: 'S002', name: 'Student 2', batch: 'Batch B' },
  status: 'IN_PROGRESS',
  connection: 'CONNECTED',
  attemptNo: 1,
  startedAt: new Date().toISOString(),
  endsAt: new Date(Date.now() + 3_600_000).toISOString(),
  extraTimeMinutes: 0,
  submittedAt: null,
  lastHeartbeatAt: new Date().toISOString(),
  machine: { ip: '10.0.0.2', userAgent: 'Chrome', sebVerified: true },
  progress: [
    { position: 1, subject: 'PHY', state: 'ANSWERED', timeSpentMs: 10 },
    { position: 2, subject: 'PHY', state: 'NOT_VISITED', timeSpentMs: 0 },
  ],
  events: [
    {
      id: '1',
      type: 'NETWORK_DISCONNECT',
      severity: 'INFO',
      source: 'SERVER',
      serverTs: new Date().toISOString(),
      reviewOutcome: null,
    },
    {
      id: '2',
      type: 'FULLSCREEN_EXIT',
      severity: 'WARNING',
      source: 'CLIENT',
      serverTs: new Date().toISOString(),
      reviewOutcome: null,
    },
  ],
  ...over,
});

describe('exam monitor page', () => {
  beforeEach(() => {
    for (const m of [session, forceSubmit, terminate, extraTime, message, events, review])
      m.mockReset();
    role = 'ADMIN';
    permissions = ['exam.monitor', 'exam.force_submit', 'exam.terminate', 'exam.extra_time'];
    feedState.current = {
      ready: true,
      live: true,
      alerts: [
        {
          id: 'a1',
          type: 'DEVTOOLS',
          severity: 'WARNING',
          studentCode: 'S002',
          name: 'Student 2',
          at: new Date().toISOString(),
        },
      ],
      rows: Object.fromEntries(
        [
          row(1),
          row(2, { status: 'DISCONNECTED', securityEvents: 2 }),
          row(3, { status: 'NOT_STARTED', sessionId: null, total: 0, answered: 0 }),
        ].map((r) => [r.studentId, r]),
      ),
    };
    session.mockResolvedValue(detail());
  });

  const open = () => wrap(<ExamMonitorPage />, '/admin/monitoring/7', '/admin/monitoring/:examId');

  it('shows the counts, marks live, and lists the disconnected student first', async () => {
    open();
    expect(await screen.findByText('Live')).toBeInTheDocument();
    expect(screen.getByText('Their exam continues')).toBeInTheDocument();
    const names = screen
      .getAllByRole('row')
      .slice(1)
      .map((r) => within(r).getAllByRole('cell')[0]!.textContent);
    expect(names[0]).toContain('Student 2');
  });

  it('says it is polling when the socket is down, rather than looking live', async () => {
    feedState.current!.live = false;
    open();
    expect(await screen.findByText('Polling every 10 s')).toBeInTheDocument();
  });

  it('shows recent alerts, and narrows the list as the filters change', async () => {
    const user = userEvent.setup();
    open();
    expect(await screen.findByText('Recent alerts')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Not started' }));
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('Student 3');
  });

  it("opens a student's session from their name, but not for someone who has not started", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole('button', { name: 'Student 2' }));
    expect(await screen.findByRole('dialog', { name: 'Session details' })).toBeInTheDocument();
    expect(session).toHaveBeenCalledWith('102');
    expect(screen.queryByRole('button', { name: 'Student 3' })).not.toBeInTheDocument();
  });

  it('offers a broadcast to an admin only', async () => {
    const user = userEvent.setup();
    message.mockResolvedValue({ sent: true });
    open();
    await user.type(await screen.findByLabelText('Message'), 'Ten minutes left');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(message).toHaveBeenCalledWith('7', 'Ten minutes left'));
  });

  it('hides the broadcast from staff', async () => {
    role = 'STAFF';
    open();
    await screen.findByText('Live');
    expect(screen.queryByText('Message every student')).not.toBeInTheDocument();
  });
});

describe('session drawer', () => {
  beforeEach(() => {
    for (const m of [session, forceSubmit, terminate, extraTime]) m.mockReset();
    role = 'ADMIN';
    permissions = ['exam.monitor', 'exam.force_submit', 'exam.terminate', 'exam.extra_time'];
    session.mockResolvedValue(detail());
  });
  const open = () => wrap(<SessionDrawer sessionId="102" onClose={() => undefined} />, '/', '/');

  it('shows progress without answers, and labels who saw each event', async () => {
    open();
    expect(await screen.findByText('Student 2')).toBeInTheDocument();
    expect(screen.getByText(/never what they answered/)).toBeInTheDocument();
    expect(screen.getByText('server')).toBeInTheDocument();
    expect(screen.getByText('browser')).toBeInTheDocument();
    expect(screen.getByText(/Nothing here has ended or penalized this exam/)).toBeInTheDocument();
  });

  it('offers only the actions the viewer holds the grant for', async () => {
    permissions = ['exam.monitor', 'exam.extra_time'];
    open();
    await screen.findByText('Student 2');
    expect(screen.getByRole('button', { name: 'Add time' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Terminate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit their exam' })).not.toBeInTheDocument();
  });

  it('offers no actions on a session that has ended', async () => {
    session.mockResolvedValue(detail({ status: 'SUBMITTED', connection: 'SUBMITTED' }));
    open();
    expect(await screen.findByText(/This session has ended/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Terminate' })).not.toBeInTheDocument();
  });

  it('will not terminate without a reason, and sends it with the reason', async () => {
    const user = userEvent.setup();
    terminate.mockResolvedValue({});
    open();
    await user.click(await screen.findByRole('button', { name: 'Terminate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Terminate this exam?' });
    const go = within(dialog).getByRole('button', { name: 'Terminate' });
    expect(go).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason/), 'abc');
    expect(go).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Reason/), 'de second device');
    expect(go).toBeEnabled();
    await user.click(go);
    await waitFor(() => expect(terminate).toHaveBeenCalledWith('102', 'abcde second device'));
  });

  it('validates the minutes for extra time', async () => {
    const user = userEvent.setup();
    extraTime.mockResolvedValue({});
    open();
    await user.click(await screen.findByRole('button', { name: 'Add time' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add time' });
    const go = within(dialog).getByRole('button', { name: 'Add time' });
    await user.type(within(dialog).getByLabelText(/Reason/), 'Fire drill interruption');

    for (const bad of ['0', '181', '1.5', 'x', '']) {
      await user.clear(within(dialog).getByLabelText('Minutes'));
      if (bad) await user.type(within(dialog).getByLabelText('Minutes'), bad);
      expect(go, `minutes "${bad}"`).toBeDisabled();
    }
    await user.clear(within(dialog).getByLabelText('Minutes'));
    await user.type(within(dialog).getByLabelText('Minutes'), '15');
    expect(go).toBeEnabled();
    await user.click(go);
    await waitFor(() =>
      expect(extraTime).toHaveBeenCalledWith('102', 15, 'Fire drill interruption'),
    );
  });

  it("shows the server's refusal inside the dialog", async () => {
    const user = userEvent.setup();
    const { ApiError } = await import('../../lib/api');
    forceSubmit.mockRejectedValue(new ApiError('CONFLICT', 'That session has already ended.', 409));
    open();
    await user.click(await screen.findByRole('button', { name: 'Submit their exam' }));
    const dialog = await screen.findByRole('dialog', { name: 'Submit this exam now?' });
    await user.type(within(dialog).getByLabelText(/Reason/), 'Student unwell');
    await user.click(within(dialog).getByRole('button', { name: 'Submit their exam' }));
    expect(await within(dialog).findByText('That session has already ended.')).toBeInTheDocument();
  });
});

describe('security events page', () => {
  const ev = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    type: 'FULLSCREEN_EXIT',
    severity: 'WARNING',
    source: 'CLIENT',
    details: {},
    serverTs: new Date().toISOString(),
    sessionId: '102',
    exam: { id: '7', name: 'Mock' },
    student: { code: 'S002', name: 'Student 2', batch: 'Batch B' },
    review: null,
    ...over,
  });

  beforeEach(() => {
    events.mockReset();
    review.mockReset();
    role = 'STAFF';
    permissions = ['security.view', 'security.review'];
    events.mockResolvedValue({
      data: [
        ev('1'),
        ev('2', { type: 'SEB_KEY_MISMATCH', severity: 'CRITICAL', source: 'SERVER' }),
        ev('3', {
          review: { outcome: 'DISMISSED', note: '', by: 'Pat', at: new Date().toISOString() },
        }),
      ],
      meta: { page: 1, limit: 25, total: 3 },
    });
  });
  const open = () => wrap(<SecurityEventsPage />, '/staff/security', '/staff/security');

  it('labels server-detected and browser-reported events apart', async () => {
    open();
    expect(await screen.findByText('detected by the server')).toBeInTheDocument();
    expect(screen.getAllByText('reported by the browser').length).toBeGreaterThan(0);
  });

  it('asks for unreviewed events by default', async () => {
    open();
    await screen.findByText('detected by the server');
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ reviewed: 'false' }));
  });

  it('records a review with the outcome and note, and says it changes nothing about the exam', async () => {
    const user = userEvent.setup();
    review.mockResolvedValue({});
    open();
    await user.click((await screen.findAllByRole('button', { name: 'Review' }))[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Review event' });
    expect(within(dialog).getByText(/does not change the exam/)).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('Outcome'), 'ESCALATED');
    await user.type(within(dialog).getByLabelText(/Note/), 'Second device suspected');
    await user.click(within(dialog).getByRole('button', { name: 'Record review' }));
    await waitFor(() =>
      expect(review).toHaveBeenCalledWith('1', 'ESCALATED', 'Second device suspected'),
    );
  });

  it('shows who reviewed an event, and no review button for it', async () => {
    open();
    expect(await screen.findByText('Pat')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Review' })).toHaveLength(2);
  });

  it('shows "Pending" instead of a button to someone who may view but not review', async () => {
    permissions = ['security.view'];
    open();
    await screen.findByText('detected by the server');
    expect(screen.queryByRole('button', { name: 'Review' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Pending').length).toBe(2);
  });
});

describe('monitoring list (redesign)', () => {
  beforeEach(() => {
    live.mockReset();
    role = 'ADMIN';
    permissions = ['exam.monitor'];
    live.mockResolvedValue([
      {
        id: '7',
        name: 'Mock',
        status: 'LIVE',
        windowStart: new Date().toISOString(),
        windowEnd: new Date(Date.now() + 3_600_000).toISOString(),
        durationMinutes: 60,
        total: 10,
        notStarted: 2,
        connected: 6,
        disconnected: 1,
        finished: 1,
      },
    ]);
  });

  it('opens each exam on its hub monitor tab', async () => {
    wrap(<MonitoringPage />, '/admin/monitoring', '/admin/monitoring');
    expect(await screen.findByRole('link', { name: 'Mock' })).toHaveAttribute(
      'href',
      '/admin/exams/7/monitor',
    );
  });
});

describe('session drawer (redesign)', () => {
  beforeEach(() => {
    session.mockReset();
    role = 'ADMIN';
    permissions = ['exam.monitor'];
    session.mockResolvedValue(detail());
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    wrap(<SessionDrawer sessionId="102" onClose={onClose} />, '/', '/');
    await screen.findByText('Student 2');
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

describe('security events (redesign)', () => {
  beforeEach(() => {
    events.mockReset();
    role = 'STAFF';
    permissions = ['security.view'];
    events.mockResolvedValue({ data: [], meta: { page: 1, limit: 25, total: 0 } });
  });

  it('filters by severity from the table toolbar', async () => {
    wrap(<SecurityEventsPage />, '/staff/security', '/staff/security');
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Severity' }),
      'CRITICAL',
    );
    await waitFor(() =>
      expect(events).toHaveBeenLastCalledWith(
        expect.objectContaining({ severity: 'CRITICAL', page: 1 }),
      ),
    );
    expect(await screen.findByText('No events')).toBeInTheDocument();
  });
});
