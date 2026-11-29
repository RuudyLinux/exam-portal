import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ResponseState, StudentQuestion } from '@exam/shared';
import { RESPONSE_STATE_LABELS } from '@exam/shared';

import { RichText } from '../../components/RichText';
import { questionImageUrl } from '../../lib/endpoints';
import { useSession } from '../auth/useAuth';
import { formatRemaining, timerLevel } from './clock';
import { useRunner, type Runner } from './useRunner';

const PALETTE_CLASS: Record<ResponseState, string> = {
  NOT_VISITED: 'bg-[var(--color-palette-not-visited)] text-[var(--color-exam-ink)]',
  NOT_ANSWERED: 'bg-[var(--color-palette-not-answered)] text-white',
  ANSWERED: 'bg-[var(--color-palette-answered)] text-white',
  MARKED: 'bg-[var(--color-palette-marked)] text-white rounded-full',
  ANSWERED_MARKED:
    'bg-[var(--color-palette-marked)] text-white rounded-full ring-2 ring-[var(--color-palette-answered)]',
};

const TIMER_CLASS = {
  normal: 'text-[var(--color-timer-normal)]',
  warning: 'text-[var(--color-timer-warning)]',
  critical: 'text-[var(--color-timer-critical)]',
} as const;

const SYNC_LABEL = {
  saved: { text: 'All answers saved', tone: 'text-[#9be3b4]' },
  saving: { text: 'Saving…', tone: 'text-white/80' },
  offline: {
    text: 'Offline — answers are kept on this computer',
    tone: 'text-[var(--color-timer-warning)]',
  },
  auth: {
    text: 'Signed out — answers are kept; sign in again',
    tone: 'text-[var(--color-timer-critical)]',
  },
} as const;

/**
 * The examination runner. Not built on the dashboard layout: its own chunk, its
 * own tokens, larger type and hit targets, no animation.
 */
export default function ExamRunner() {
  const { sessionId } = useParams<{ sessionId: string }>();
  if (!sessionId) return <Fatal message="No exam session was specified." />;
  return <Runner key={sessionId} sessionId={sessionId} />;
}

function Fatal({ message }: { message: string }) {
  return (
    <div className="exam-surface flex min-h-full items-center justify-center p-8">
      <div className="max-w-md rounded-[var(--radius-card)] bg-[var(--color-exam-paper)] p-8 text-center">
        <p role="alert" className="text-[var(--color-exam-ink)]">
          {message}
        </p>
        <Link className="mt-4 inline-block text-[var(--color-brand)] underline" to="/student/exams">
          Back to my examinations
        </Link>
      </div>
    </div>
  );
}

function Runner({ sessionId }: { sessionId: string }) {
  const r = useRunner(sessionId);

  if (r.phase === 'loading') {
    return (
      <div className="exam-surface flex min-h-full items-center justify-center text-[var(--color-ink-muted)]">
        Loading your paper…
      </div>
    );
  }
  if (r.phase === 'error') return <Fatal message={r.error ?? 'Something went wrong.'} />;
  if (r.phase === 'ended') return <Submitted runner={r} />;
  return <RunnerView runner={r} />;
}

function Submitted({ runner }: { runner: Runner }) {
  const s = runner.summary;
  return (
    <div className="exam-surface flex min-h-full items-center justify-center p-8">
      <div className="w-full max-w-lg rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-exam-paper)] p-8 shadow-[var(--shadow-card)]">
        <h1 className="font-display text-2xl font-extrabold text-[var(--color-exam-ink)]">
          {s?.status === 'AUTO_SUBMITTED'
            ? 'Time is up — your exam was submitted'
            : 'Your exam has been submitted'}
        </h1>
        <p className="mt-2 text-sm text-[var(--color-ink-muted)]">
          Your answers are saved. You can close this window or return to your dashboard.
        </p>
        {s ? (
          <dl className="mt-6 grid grid-cols-2 gap-3 text-sm">
            {[
              ['Questions', s.total],
              ['Answered', s.answered],
              ['Not answered', s.notAnswered + s.notVisited],
              ['Marked for review', s.marked],
            ].map(([k, v]) => (
              <div
                key={String(k)}
                className="rounded-[var(--radius-control)] bg-[var(--color-exam-bg)] px-3 py-2"
              >
                <dt className="text-[var(--color-ink-muted)]">{k}</dt>
                <dd className="text-lg font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {s?.result ? (
          <p className="mt-4 text-sm">
            Score: <strong>{s.result.marksObtained}</strong> / {s.result.maxMarks}
          </p>
        ) : (
          <p className="mt-4 text-sm text-[var(--color-ink-muted)]">
            Results will appear when they are released.
          </p>
        )}
        <Link
          className="mt-6 inline-block rounded-[var(--radius-control)] bg-[var(--color-brand)] px-5 py-2.5 text-sm font-semibold text-white"
          to="/student/exams"
        >
          Back to my examinations
        </Link>
      </div>
    </div>
  );
}

function RunnerView({ runner }: { runner: Runner }) {
  const { user } = useSession();
  const { view, index, responses, remainingSec, sync, counts, actions } = runner;
  const [confirming, setConfirming] = useState(false);
  if (!view) return null;

  const questions = view.questions;
  const q = questions[index]!;
  const response = responses[q.paperQuestionId];
  const selected = new Set(response?.selectedOptionIds ?? []);
  const marked = response?.state === 'MARKED' || response?.state === 'ANSWERED_MARKED';
  const level = timerLevel(remainingSec);
  const isLast = index === questions.length - 1;

  // Section tabs: one per subject, in paper order.
  const sections = questions.reduce<{ id: number; name: string; first: number }[]>((acc, qu, i) => {
    if (!acc.some((s) => s.id === qu.subject.id))
      acc.push({ id: qu.subject.id, name: qu.subject.name, first: i });
    return acc;
  }, []);

  return (
    <div className="exam-surface flex h-full min-h-screen flex-col select-none">
      <header className="flex flex-wrap items-center justify-between gap-3 bg-[var(--color-exam-header)] px-6 py-3 text-[var(--color-exam-header-ink)] shadow-md">
        <div>
          <p className="font-display text-lg font-bold">{view.session.examName}</p>
          <p className="text-xs text-white/70">{user?.fullName}</p>
        </div>
        <div className="flex items-center gap-6">
          <span
            className="rounded-full border border-white/30 px-3 py-1 text-xs text-white/80"
            title="This examination is monitored. Leaving the window or full-screen view is recorded for your invigilator."
          >
            Activity monitored · {runner.monitoredEvents}{' '}
            {runner.monitoredEvents === 1 ? 'event' : 'events'}
          </span>
          <span role="status" className={`text-xs ${SYNC_LABEL[sync].tone}`}>
            {SYNC_LABEL[sync].text}
            {runner.pendingCount > 0 ? ` (${runner.pendingCount} pending)` : ''}
          </span>
          <div className="text-right">
            <p className="text-[10px] tracking-wide text-white/60 uppercase">Time left</p>
            <p
              role="timer"
              aria-label={`Time left ${formatRemaining(remainingSec)}`}
              className={`font-mono text-2xl font-semibold tabular-nums ${TIMER_CLASS[level]}`}
            >
              {formatRemaining(remainingSec)}
            </p>
          </div>
        </div>
      </header>

      {runner.notice !== null ? (
        <div
          role="alert"
          className="flex items-center justify-between bg-[var(--color-brand)] px-6 py-2 text-sm font-medium text-white"
        >
          <span>Message from your invigilator: {runner.notice}</span>
          <button className="underline" onClick={actions.dismissNotice}>
            Dismiss
          </button>
        </div>
      ) : null}

      {runner.warning !== null ? (
        <div
          role="alert"
          className="flex items-center justify-between bg-[var(--color-timer-warning)] px-6 py-2 text-sm font-medium text-black"
        >
          <span>
            {runner.warning} minute{runner.warning === 1 ? '' : 's'} remaining.
          </span>
          <button className="underline" onClick={actions.dismissWarning}>
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="flex flex-1 flex-col lg:flex-row">
        <main className="flex flex-1 flex-col p-6">
          {sections.length > 1 ? (
            <nav aria-label="Sections" className="mb-4 flex gap-2">
              {sections.map((s) => {
                const active = q.subject.id === s.id;
                return (
                  <button
                    key={s.id}
                    onClick={() => actions.go(s.first)}
                    aria-current={active}
                    className={`rounded-[var(--radius-control)] px-4 py-2 text-sm font-medium ${
                      active
                        ? 'bg-[var(--color-exam-header)] text-white'
                        : 'bg-white text-[var(--color-exam-ink)]'
                    }`}
                  >
                    {s.name}
                  </button>
                );
              })}
            </nav>
          ) : null}

          <section
            aria-label={`Question ${q.position}`}
            className="flex-1 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-exam-paper)] p-6 shadow-[var(--shadow-card)] sm:p-8"
          >
            <p className="mb-3 flex justify-between text-sm text-[var(--color-ink-muted)]">
              <span className="font-semibold text-[var(--color-exam-ink)]">
                Question {q.position}
              </span>
              <span>
                +{q.marks} / −{q.negativeMarks} ·{' '}
                {q.type === 'MULTI_CORRECT' ? 'One or more correct' : 'Single correct'}
              </span>
            </p>
            <div className="text-[length:var(--text-exam-question)] leading-relaxed">
              <RichText text={q.body} className="!text-[length:var(--text-exam-question)]" />
            </div>
            {q.imagePath ? (
              <img
                src={questionImageUrl(q.imagePath)}
                alt="Figure for this question"
                className="mt-4 max-h-80 rounded border border-[var(--color-border)]"
              />
            ) : null}

            <ul
              className="mt-6 flex flex-col gap-3"
              role={q.type === 'SINGLE_CORRECT' ? 'radiogroup' : 'group'}
              aria-label="Options"
            >
              {q.options.map((o, i) => (
                <OptionRow
                  key={o.id}
                  letter={String.fromCharCode(65 + i)}
                  option={o}
                  multi={q.type === 'MULTI_CORRECT'}
                  checked={selected.has(o.id)}
                  onSelect={() => actions.select(o.id)}
                />
              ))}
            </ul>
          </section>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Nav
              onClick={() => actions.go(index - 1)}
              disabled={index === 0 || !view.session.allowBackNavigation}
            >
              Previous
            </Nav>
            <Nav onClick={actions.markAndNext} tone="purple">
              Mark for Review &amp; Next
            </Nav>
            <Nav onClick={actions.clear} disabled={selected.size === 0}>
              Clear Response
            </Nav>
            <Nav onClick={actions.toggleMark} tone="purple" pressed={marked}>
              {marked ? 'Unmark Review' : 'Mark for Review'}
            </Nav>
            <span className="flex-1" />
            <Nav onClick={actions.saveAndNext} tone="primary">
              {isLast ? 'Save' : 'Save & Next'}
            </Nav>
          </div>
        </main>

        <aside
          aria-label="Question palette"
          className="w-full border-l border-[var(--color-border)] bg-[var(--color-exam-paper)] p-5 lg:w-80"
        >
          <Legend counts={counts} />
          <div className="mt-4 grid grid-cols-5 gap-2">
            {questions.map((qu, i) => (
              <PaletteButton
                key={qu.paperQuestionId}
                question={qu}
                state={responses[qu.paperQuestionId]?.state ?? 'NOT_VISITED'}
                current={i === index}
                onClick={() => actions.go(i)}
                disabled={!view.session.allowBackNavigation && i < index}
              />
            ))}
          </div>
          <button
            onClick={() => setConfirming(true)}
            className="mt-6 h-12 w-full rounded-[var(--radius-control)] bg-[var(--color-exam-header)] text-base font-semibold text-white"
          >
            Submit exam
          </button>
        </aside>
      </div>

      {confirming ? <SubmitDialog runner={runner} onClose={() => setConfirming(false)} /> : null}
    </div>
  );
}

function OptionRow({
  letter,
  option,
  multi,
  checked,
  onSelect,
}: {
  letter: string;
  option: StudentQuestion['options'][number];
  multi: boolean;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        role={multi ? 'checkbox' : 'radio'}
        aria-checked={checked}
        onClick={onSelect}
        className={`flex min-h-14 w-full items-center gap-4 rounded-[var(--radius-control)] border-2 px-4 py-3 text-left text-[length:var(--text-exam-option)] ${
          checked
            ? 'border-[var(--color-brand)] bg-[var(--color-brand-subtle)]'
            : 'border-[var(--color-border)] bg-white hover:bg-[var(--color-exam-bg)]'
        }`}
      >
        <span
          aria-hidden
          className={`flex h-8 w-8 shrink-0 items-center justify-center border-2 text-sm font-semibold ${
            multi ? 'rounded' : 'rounded-full'
          } ${checked ? 'border-[var(--color-brand)] bg-[var(--color-brand)] text-white' : 'border-[var(--color-border-strong)]'}`}
        >
          {letter}
        </span>
        <span className="flex-1">
          <RichText text={option.body} className="!text-[length:var(--text-exam-option)]" />
          {option.imagePath ? (
            <img
              src={questionImageUrl(option.imagePath)}
              alt=""
              className="mt-2 max-h-32 rounded"
            />
          ) : null}
        </span>
      </button>
    </li>
  );
}

function Nav({
  children,
  onClick,
  disabled,
  tone = 'plain',
  pressed,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'plain' | 'primary' | 'purple';
  pressed?: boolean;
}) {
  const tones = {
    plain: 'bg-white text-[var(--color-exam-ink)] border-[var(--color-border-strong)]',
    primary: 'bg-[var(--color-brand)] text-white border-transparent',
    purple: 'bg-white text-[var(--color-palette-marked)] border-[var(--color-palette-marked)]',
  } as const;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
      className={`h-12 rounded-[var(--radius-control)] border px-5 text-sm font-medium disabled:opacity-40 ${tones[tone]}`}
    >
      {children}
    </button>
  );
}

function PaletteButton({
  question,
  state,
  current,
  onClick,
  disabled,
}: {
  question: StudentQuestion;
  state: ResponseState;
  current: boolean;
  onClick: () => void;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Question ${question.position}: ${RESPONSE_STATE_LABELS[state]}`}
      aria-current={current ? 'true' : undefined}
      className={`h-10 rounded text-sm font-semibold tabular-nums disabled:opacity-50 ${PALETTE_CLASS[state]} ${
        current ? 'outline-2 outline-offset-2 outline-[var(--color-exam-ink)]' : ''
      }`}
    >
      {question.position}
    </button>
  );
}

function Legend({ counts }: { counts: Runner['counts'] }) {
  const items: [ResponseState, number][] = [
    ['ANSWERED', counts.answered],
    ['NOT_ANSWERED', counts.notAnswered],
    ['NOT_VISITED', counts.notVisited],
    ['MARKED', counts.marked],
    ['ANSWERED_MARKED', counts.answeredMarked],
  ];
  return (
    <ul className="grid grid-cols-1 gap-1.5 text-xs">
      {items.map(([state, n]) => (
        <li key={state} className="flex items-center gap-2">
          <span
            className={`inline-flex h-6 w-6 items-center justify-center text-[11px] font-semibold ${PALETTE_CLASS[state]}`}
          >
            {n}
          </span>
          {RESPONSE_STATE_LABELS[state]}
        </li>
      ))}
    </ul>
  );
}

function SubmitDialog({ runner, onClose }: { runner: Runner; onClose: () => void }) {
  const c = runner.counts;
  const unanswered = c.notAnswered + c.notVisited + c.marked;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Submit exam"
        className="w-full max-w-md rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-exam-paper)] p-6 shadow-[var(--shadow-pop)]"
      >
        <h2 className="font-display text-xl font-bold">Submit your exam?</h2>
        <p className="mt-1 text-sm text-[var(--color-ink-muted)]">
          You cannot change your answers after submitting.
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
          <dt>Answered</dt>
          <dd className="text-right font-semibold tabular-nums">{c.answered + c.answeredMarked}</dd>
          <dt>Not answered</dt>
          <dd
            className={`text-right font-semibold tabular-nums ${unanswered > 0 ? 'text-[var(--color-danger)]' : ''}`}
          >
            {unanswered}
          </dd>
          <dt>Marked for review</dt>
          <dd className="text-right font-semibold tabular-nums">{c.marked + c.answeredMarked}</dd>
          <dt>Not visited</dt>
          <dd className="text-right font-semibold tabular-nums">{c.notVisited}</dd>
        </dl>
        {runner.pendingCount > 0 ? (
          <p className="mt-3 text-sm text-[var(--color-warning)]">
            {runner.pendingCount} answer{runner.pendingCount === 1 ? ' is' : 's are'} still being
            sent.
          </p>
        ) : null}
        {runner.submitError ? (
          <p role="alert" className="mt-3 text-sm text-[var(--color-danger)]">
            {runner.submitError}
          </p>
        ) : null}
        <div className="mt-6 flex justify-end gap-2">
          <button
            className="h-11 rounded-[var(--radius-control)] border px-4 text-sm"
            onClick={onClose}
            disabled={runner.submitting}
          >
            Go back
          </button>
          <button
            className="h-11 rounded-[var(--radius-control)] bg-[var(--color-danger)] px-5 text-sm font-semibold text-white disabled:opacity-60"
            onClick={() => void runner.actions.submit()}
            disabled={runner.submitting}
          >
            {runner.submitting ? 'Submitting…' : 'Yes, submit'}
          </button>
        </div>
      </div>
    </div>
  );
}
