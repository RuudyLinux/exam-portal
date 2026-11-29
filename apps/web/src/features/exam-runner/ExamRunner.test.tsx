import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { SessionSummary, SessionView } from '@exam/shared';

import ExamRunner from './ExamRunner';

const bulk = vi.fn();
const submit = vi.fn();
const summary = vi.fn();
const view = vi.fn();
const heartbeat = vi.fn();
const event = vi.fn();

// The live channel is optional by design, so most tests ignore it; those that
// cover it drive the handlers the screen registered.
type PushHandlers = {
  onEnded: (reason: string) => void;
  onClock: (c: { serverNow: string; endsAt: string; remainingSec: number }) => void;
  onMessage: (text: string) => void;
};
const push = vi.hoisted(() => ({ handlers: null as null | PushHandlers }));
vi.mock('./push', () => ({
  connectExamPush: (_id: string, h: PushHandlers) => {
    push.handlers = h;
    return () => undefined;
  },
}));

vi.mock('../auth/useAuth', () => ({
  useSession: () => ({ user: { fullName: 'Asha Menon', role: 'STUDENT', permissions: [] } }),
}));

vi.mock('../../lib/endpoints', () => ({
  questionImageUrl: (n: string) => `/img/${n}`,
  examSession: {
    view: (...a: unknown[]) => view(...a),
    bulk: (...a: unknown[]) => bulk(...a),
    submit: (...a: unknown[]) => submit(...a),
    summary: (...a: unknown[]) => summary(...a),
    heartbeat: (...a: unknown[]) => heartbeat(...a),
    event: (...a: unknown[]) => event(...a),
  },
}));

const questions = [1, 2, 3].map((n) => ({
  paperQuestionId: String(100 + n),
  position: n,
  type: (n === 3 ? 'MULTI_CORRECT' : 'SINGLE_CORRECT') as 'SINGLE_CORRECT' | 'MULTI_CORRECT',
  body: `Question body ${n}`,
  imagePath: null,
  marks: 4,
  negativeMarks: 1,
  subject: { id: 1, code: 'PHY', name: 'Physics' },
  options: [0, 1, 2].map((k) => ({ id: `${n}${k}`, body: `Option ${n}.${k}`, imagePath: null })),
}));

const sessionView = (over: Partial<SessionView['session']> = {}): SessionView => ({
  session: {
    id: 's1',
    examId: '1',
    examName: 'Mock Test',
    status: 'IN_PROGRESS',
    startedAt: new Date().toISOString(),
    attemptNo: 1,
    durationMinutes: 60,
    totalMarks: 12,
    allowBackNavigation: true,
    serverNow: new Date().toISOString(),
    endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    remainingSec: 3600,
    ...over,
  },
  questions,
  responses: questions.map((q) => ({
    paperQuestionId: q.paperQuestionId,
    selectedOptionIds: [],
    state: 'NOT_VISITED' as const,
    revision: 0,
    timeSpentMs: 0,
  })),
});

const done: SessionSummary = {
  status: 'SUBMITTED',
  submittedAt: new Date().toISOString(),
  total: 3,
  answered: 1,
  notAnswered: 2,
  marked: 0,
  notVisited: 0,
};

const okBulk = async (_id: string, writes: { paperQuestionId: string }[]) => ({
  results: writes.map((w) => ({ paperQuestionId: w.paperQuestionId, status: 'applied' })),
});

function renderRunner() {
  return render(
    <MemoryRouter initialEntries={['/exam/s1']}>
      <Routes>
        <Route path="/exam/:sessionId" element={<ExamRunner />} />
      </Routes>
    </MemoryRouter>,
  );
}

const palette = () => screen.getByRole('complementary', { name: /question palette/i });
const paletteState = (n: number) =>
  within(palette()).getByRole('button', { name: new RegExp(`^Question ${n}:`) });

describe('exam runner', () => {
  beforeEach(() => {
    localStorage.clear();
    for (const m of [bulk, submit, summary, view, heartbeat, event]) m.mockReset();
    view.mockResolvedValue(sessionView());
    bulk.mockImplementation(okBulk);
    heartbeat.mockResolvedValue({
      serverNow: new Date().toISOString(),
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      remainingSec: 3600,
      status: 'IN_PROGRESS',
    });
    event.mockResolvedValue(undefined);
    summary.mockResolvedValue(done);
    submit.mockResolvedValue(done);
  });

  it('shows the paper, the timer and a palette, and turns the first question Not Answered on viewing it', async () => {
    renderRunner();

    expect(await screen.findByText('Question body 1')).toBeInTheDocument();
    expect(screen.getByRole('timer').textContent).toMatch(/^(01:00:00|00:59:\d\d)$/);
    expect(screen.getByText('Option 1.0')).toBeInTheDocument();
    // The first visit lands in an effect after the paper paints; under load
    // the paper can be found before that effect commits.
    await waitFor(() => expect(paletteState(1)).toHaveAccessibleName(/Not Answered/));
    expect(paletteState(2)).toHaveAccessibleName(/Not Visited/);
  });

  it('marks a question Answered immediately and sends it to the server', async () => {
    const user = userEvent.setup();
    renderRunner();
    await screen.findByText('Question body 1');

    await user.click(screen.getByRole('radio', { name: /Option 1\.1/ }));

    expect(paletteState(1)).toHaveAccessibleName(/Question 1: Answered$/);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('All answers saved'));
    const sent = bulk.mock.calls.flatMap(
      (c) => c[1] as { paperQuestionId: string; selectedOptionIds: string[] }[],
    );
    expect(sent.some((w) => w.paperQuestionId === '101' && w.selectedOptionIds[0] === '11')).toBe(
      true,
    );
  });

  it('keeps one choice for a single-answer question and allows several for a multi-answer one', async () => {
    const user = userEvent.setup();
    renderRunner();
    await screen.findByText('Question body 1');

    await user.click(screen.getByRole('radio', { name: /Option 1\.0/ }));
    await user.click(screen.getByRole('radio', { name: /Option 1\.2/ }));
    expect(screen.getByRole('radio', { name: /Option 1\.0/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(screen.getByRole('radio', { name: /Option 1\.2/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    await user.click(paletteState(3));
    await user.click(await screen.findByRole('checkbox', { name: /Option 3\.0/ }));
    await user.click(screen.getByRole('checkbox', { name: /Option 3\.1/ }));
    expect(screen.getByRole('checkbox', { name: /Option 3\.0/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('checkbox', { name: /Option 3\.1/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('supports mark for review, clear response and the combined states', async () => {
    const user = userEvent.setup();
    renderRunner();
    await screen.findByText('Question body 1');

    await user.click(screen.getByRole('radio', { name: /Option 1\.1/ }));
    await user.click(screen.getByRole('button', { name: 'Mark for Review' }));
    expect(paletteState(1)).toHaveAccessibleName(/Answered & Marked for Review/);

    await user.click(screen.getByRole('button', { name: 'Clear Response' }));
    expect(paletteState(1)).toHaveAccessibleName(/Question 1: Marked for Review$/);
  });

  it('Save & Next moves on and marks the next question as visited', async () => {
    const user = userEvent.setup();
    renderRunner();
    await screen.findByText('Question body 1');

    await user.click(screen.getByRole('button', { name: 'Save & Next' }));

    expect(await screen.findByText('Question body 2')).toBeInTheDocument();
    expect(paletteState(2)).toHaveAccessibleName(/Not Answered/);
    expect(paletteState(3)).toHaveAccessibleName(/Not Visited/);
  });

  it('keeps working offline, shows it, and sends everything once the connection returns', async () => {
    const user = userEvent.setup();
    let up = false;
    bulk.mockImplementation(async (id: string, writes: { paperQuestionId: string }[]) => {
      if (!up) throw new TypeError('Failed to fetch');
      return okBulk(id, writes);
    });
    renderRunner();
    await screen.findByText('Question body 1');

    await user.click(screen.getByRole('radio', { name: /Option 1\.1/ }));
    await user.click(screen.getByRole('button', { name: 'Save & Next' }));
    await user.click(await screen.findByRole('radio', { name: /Option 2\.2/ }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/Offline/));
    expect(screen.getByRole('status')).toHaveTextContent(/pending/);
    // The student sees no difference in the palette while offline.
    expect(paletteState(1)).toHaveAccessibleName(/Question 1: Answered$/);
    expect(paletteState(2)).toHaveAccessibleName(/Question 2: Answered$/);
    expect(JSON.parse(localStorage.getItem('exam:s1:queue')!).pending).toBeTruthy();

    up = true;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('All answers saved'));
    expect(JSON.parse(localStorage.getItem('exam:s1:queue')!).pending).toEqual({});
  });

  it('replays a buffer left by a crashed tab, laid over the server copy', async () => {
    localStorage.setItem(
      'exam:s1:queue',
      JSON.stringify({
        pending: {
          '102': {
            paperQuestionId: '102',
            selectedOptionIds: ['21'],
            marked: false,
            revision: 4,
            timeSpentMs: 2000,
          },
        },
        rev: { '102': 4 },
      }),
    );

    renderRunner();
    await screen.findByText('Question body 1');

    // The server never saw it, but the palette already shows it, and it is sent.
    expect(paletteState(2)).toHaveAccessibleName(/Question 2: Answered$/);
    await waitFor(() => {
      const sent = bulk.mock.calls.flatMap(
        (c) => c[1] as { paperQuestionId: string; revision: number }[],
      );
      expect(sent.find((w) => w.paperQuestionId === '102')).toMatchObject({ revision: 4 });
    });
  });

  it('never reuses a revision after a reload', async () => {
    localStorage.setItem('exam:s1:queue', JSON.stringify({ pending: {}, rev: { '101': 7 } }));
    const user = userEvent.setup();
    renderRunner();
    await screen.findByText('Question body 1');
    await user.click(screen.getByRole('radio', { name: /Option 1\.1/ }));

    await waitFor(() => {
      const sent = bulk.mock.calls.flatMap(
        (c) => c[1] as { paperQuestionId: string; revision: number }[],
      );
      expect(
        Math.min(...sent.filter((w) => w.paperQuestionId === '101').map((w) => w.revision)),
      ).toBeGreaterThan(7);
    });
  });

  it('shows the counts, sends the answers first, then submits', async () => {
    const user = userEvent.setup();
    renderRunner();
    await screen.findByText('Question body 1');
    await user.click(screen.getByRole('radio', { name: /Option 1\.1/ }));

    await user.click(screen.getByRole('button', { name: 'Submit exam' }));
    const dialog = screen.getByRole('dialog', { name: /submit exam/i });
    expect(within(dialog).getByText('Answered').nextSibling).toHaveTextContent('1');
    expect(within(dialog).getByText('Not visited').nextSibling).toHaveTextContent('2');

    await user.click(within(dialog).getByRole('button', { name: 'Yes, submit' }));

    expect(await screen.findByText('Your exam has been submitted')).toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(bulk.mock.invocationCallOrder[0]).toBeLessThan(submit.mock.invocationCallOrder[0]!);
    // Nothing is left waiting to be sent. (The key itself may have been rewritten
    // by a previous test's unmounting component; what matters is that it is empty.)
    const left = localStorage.getItem('exam:s1:queue');
    expect(left === null || Object.keys(JSON.parse(left).pending).length === 0).toBe(true);
  });

  it('does not submit when the answers cannot be sent, and says so', async () => {
    const user = userEvent.setup();
    bulk.mockRejectedValue(new TypeError('Failed to fetch'));
    renderRunner();
    await screen.findByText('Question body 1');
    await user.click(screen.getByRole('radio', { name: /Option 1\.1/ }));

    await user.click(screen.getByRole('button', { name: 'Submit exam' }));
    await user.click(screen.getByRole('button', { name: 'Yes, submit' }));

    expect(
      await screen.findByText(/could not be sent because the server cannot be reached/i),
    ).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
    expect(screen.queryByText('Your exam has been submitted')).not.toBeInTheDocument();
  });

  it('shows the submitted screen straight away for a session that has already ended', async () => {
    view.mockResolvedValue({
      ...sessionView({ status: 'AUTO_SUBMITTED' }),
      questions: [],
      responses: [],
    });
    summary.mockResolvedValue({ ...done, status: 'AUTO_SUBMITTED' });
    renderRunner();
    expect(await screen.findByText(/Time is up/)).toBeInTheDocument();
  });

  it('disables going back when the exam forbids it', async () => {
    const user = userEvent.setup();
    view.mockResolvedValue(sessionView({ allowBackNavigation: false }));
    renderRunner();
    await screen.findByText('Question body 1');
    await user.click(screen.getByRole('button', { name: 'Save & Next' }));
    await screen.findByText('Question body 2');

    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(paletteState(1)).toBeDisabled();
  });

  it('records leaving the window as evidence without ending anything', async () => {
    renderRunner();
    await screen.findByText('Question body 1');

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });

    await waitFor(() => expect(event).toHaveBeenCalledWith('s1', 'WINDOW_BLUR', undefined));
    expect(screen.getByText('Question body 1')).toBeInTheDocument();
  });

  it('shows the visible "activity monitored" indicator with a running count', async () => {
    renderRunner();
    await screen.findByText('Question body 1');
    expect(screen.getByText(/Activity monitored · 0 events/)).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    await waitFor(() =>
      expect(screen.getByText(/Activity monitored · 1 event$/)).toBeInTheDocument(),
    );
  });

  it('takes the count from the server heartbeat when it is higher than its own', async () => {
    heartbeat.mockResolvedValue({
      serverNow: new Date().toISOString(),
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      remainingSec: 3600,
      status: 'IN_PROGRESS',
      securityEventCount: 4,
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderRunner();
      await screen.findByText('Question body 1');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_500);
      });
      await waitFor(() =>
        expect(screen.getByText(/Activity monitored · 4 events/)).toBeInTheDocument(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a message from the invigilator until dismissed', async () => {
    const user = userEvent.setup();
    renderRunner();
    await screen.findByText('Question body 1');

    act(() => push.handlers!.onMessage('Ten minutes remaining'));
    expect(
      await screen.findByText(/Message from your invigilator: Ten minutes remaining/),
    ).toBeInTheDocument();

    const banner = screen.getByText(/Message from your invigilator/).closest('div')!;
    await user.click(within(banner).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Message from your invigilator/)).not.toBeInTheDocument();
  });

  it('ends at once when the invigilator submits the exam, without waiting for the next heartbeat', async () => {
    summary.mockResolvedValue({ ...done, status: 'SUBMITTED' });
    renderRunner();
    await screen.findByText('Question body 1');

    act(() => push.handlers!.onEnded('force_submit'));

    expect(await screen.findByText('Your exam has been submitted')).toBeInTheDocument();
    expect(screen.queryByText('Question body 1')).not.toBeInTheDocument();
  });

  it('applies extra time pushed by the server to the countdown', async () => {
    renderRunner();
    await screen.findByText('Question body 1');
    const before = screen.getByRole('timer').textContent;

    act(() =>
      push.handlers!.onClock({
        serverNow: new Date().toISOString(),
        endsAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
        remainingSec: 7200,
      }),
    );

    await waitFor(() => expect(screen.getByRole('timer').textContent).toMatch(/^0?[12]:/));
    expect(screen.getByRole('timer').textContent).not.toBe(before);
  });

  it('explains an unreachable server instead of showing an empty page', async () => {
    view.mockRejectedValue(new TypeError('Failed to fetch'));
    renderRunner();
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not reach the server/i);
  });
});
