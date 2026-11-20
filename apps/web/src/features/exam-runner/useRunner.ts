import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SessionSummary, SessionView } from '@exam/shared';

import { ApiError } from '../../lib/api';
import { examSession } from '../../lib/endpoints';
import { ClockSync, crossedWarning } from './clock';
import { WriteQueue } from './queue';
import { applyAnswer, countStates, mergeServer, toMap, type ResponseMap } from './responses';
import { connectExamPush } from './push';
import { installSignals } from './signals';
import { flushQueue } from './sync';

export type RunnerPhase = 'loading' | 'error' | 'running' | 'ended';
export type SyncState = 'saved' | 'saving' | 'offline' | 'auth';

const HEARTBEAT_MS = 10_000;
const FLUSH_DEBOUNCE_MS = 250;
/** The same event is not re-reported more often than this. */
const EVENT_THROTTLE_MS = 3000;

export interface Runner {
  phase: RunnerPhase;
  error: string | null;
  view: SessionView | null;
  summary: SessionSummary | null;
  responses: ResponseMap;
  index: number;
  remainingSec: number;
  sync: SyncState;
  pendingCount: number;
  /** Set when a 15/5/1-minute threshold is crossed; cleared by dismissWarning. */
  warning: number | null;
  submitError: string | null;
  submitting: boolean;
  /** Events recorded against this session, shown as the "activity monitored" count. */
  monitoredEvents: number;
  /** The latest message from the invigilator, until dismissed. */
  notice: string | null;
  counts: ReturnType<typeof countStates>;
  actions: {
    select: (optionId: string) => void;
    clear: () => void;
    toggleMark: () => void;
    go: (index: number) => boolean;
    saveAndNext: () => void;
    markAndNext: () => void;
    submit: () => Promise<void>;
    dismissWarning: () => void;
    dismissNotice: () => void;
  };
}

/**
 * The runner's whole state machine, in one place.
 *
 * The server is the record and the clock; this holds only what is needed to keep
 * the screen responsive while that remains true. Every answer is written to the
 * local queue first, so nothing the student does can be lost to a dropped
 * connection, and the queue is replayed on reconnect or reload.
 */
export function useRunner(sessionId: string): Runner {
  const queue = useMemo(() => new WriteQueue(sessionId), [sessionId]);
  const clock = useMemo(() => new ClockSync(), []);

  const [phase, setPhase] = useState<RunnerPhase>('loading');
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<SessionView | null>(null);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [responses, setResponses] = useState<ResponseMap>({});
  const [index, setIndex] = useState(0);
  const [remainingSec, setRemainingSec] = useState(0);
  const [sync, setSync] = useState<SyncState>('saved');
  const [pendingCount, setPendingCount] = useState(0);
  const [warning, setWarning] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [monitoredEvents, setMonitoredEvents] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const responsesRef = useRef<ResponseMap>({});
  const indexRef = useRef(0);
  const shownAt = useRef(Date.now());
  const flushing = useRef(false);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEvent = useRef<Record<string, number>>({});
  const ended = useRef(false);

  responsesRef.current = responses;
  indexRef.current = index;

  // ── ending ────────────────────────────────────────────────────────────────

  const finish = useCallback(async () => {
    if (ended.current) return;
    ended.current = true;
    try {
      // The summary endpoint settles an expired session before answering.
      setSummary(await examSession.summary(sessionId));
    } catch {
      // Still show the ended screen; the summary can be reopened from the dashboard.
    }
    queue.clear();
    setPhase('ended');
  }, [queue, sessionId]);

  // ── syncing ───────────────────────────────────────────────────────────────

  const flush = useCallback(async (): Promise<ReturnType<typeof flushQueue>> => {
    if (flushing.current) return { kind: 'idle' };
    flushing.current = true;
    setSync(queue.size > 0 ? 'saving' : 'saved');
    try {
      const result = await flushQueue(queue, (writes) => examSession.bulk(sessionId, writes));
      setPendingCount(queue.size);

      if (result.kind === 'ok' && result.corrections.length > 0) {
        setResponses((r) => mergeServer(r, result.corrections));
      }
      if (result.kind === 'offline') setSync('offline');
      else if (result.kind === 'auth') setSync('auth');
      else setSync(queue.size > 0 ? 'saving' : 'saved');
      if (result.kind === 'ended') void finish();
      return result;
    } finally {
      flushing.current = false;
    }
  }, [finish, queue, sessionId]);

  const scheduleFlush = useCallback(() => {
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = setTimeout(() => void flush(), FLUSH_DEBOUNCE_MS);
  }, [flush]);

  // ── writing answers ───────────────────────────────────────────────────────

  const commit = useCallback(
    (paperQuestionId: string, patch: { selectedOptionIds?: string[]; marked?: boolean }) => {
      const prev = responsesRef.current[paperQuestionId];
      const revision = queue.nextRevision(paperQuestionId, prev?.revision ?? 0);
      const spent = (prev?.timeSpentMs ?? 0) + (Date.now() - shownAt.current);
      shownAt.current = Date.now();

      const { next, entry } = applyAnswer(
        responsesRef.current,
        paperQuestionId,
        patch,
        revision,
        spent,
      );
      responsesRef.current = next;
      setResponses(next);

      queue.enqueue({
        paperQuestionId,
        selectedOptionIds: entry.selectedOptionIds,
        marked: entry.state === 'MARKED' || entry.state === 'ANSWERED_MARKED',
        revision,
        timeSpentMs: entry.timeSpentMs,
      });
      setPendingCount(queue.size);
      setSync('saving');
      scheduleFlush();
    },
    [queue, scheduleFlush],
  );

  const questions = view?.questions ?? [];
  const current = questions[index];

  /** Opening a question that has never been seen turns it from Not Visited to Not Answered. */
  const visit = useCallback(
    (i: number) => {
      const q = view?.questions[i];
      if (!q) return;
      shownAt.current = Date.now();
      if ((responsesRef.current[q.paperQuestionId]?.state ?? 'NOT_VISITED') === 'NOT_VISITED') {
        commit(q.paperQuestionId, { selectedOptionIds: [], marked: false });
      }
    },
    [commit, view],
  );

  // A debounced flush must not outlive the screen that scheduled it.
  useEffect(
    () => () => {
      if (flushTimer.current) clearTimeout(flushTimer.current);
    },
    [],
  );

  // ── loading ───────────────────────────────────────────────────────────────

  useEffect(() => {
    const abort = new AbortController();
    (async () => {
      try {
        const v = await examSession.view(sessionId, abort.signal);
        if (v.session.status !== 'IN_PROGRESS') {
          setView(v);
          await finish();
          return;
        }

        clock.update(v.session);
        let merged = toMap(v.responses);
        // Anything buffered but never acknowledged (a crash, a reload while
        // offline) is laid back over the server's copy and sent again.
        for (const w of queue.pending()) {
          if (w.revision > (merged[w.paperQuestionId]?.revision ?? 0)) {
            merged = applyAnswer(
              merged,
              w.paperQuestionId,
              { selectedOptionIds: w.selectedOptionIds, marked: w.marked },
              w.revision,
              w.timeSpentMs,
            ).next;
          }
        }
        responsesRef.current = merged;
        setResponses(merged);
        setView(v);
        setRemainingSec(clock.remainingSec());
        setPendingCount(queue.size);
        setPhase('running');
        if (queue.size > 0) void flush();
      } catch (err) {
        if (abort.signal.aborted) return;
        setError(
          err instanceof ApiError && err.status === 403
            ? 'This session does not belong to you.'
            : err instanceof ApiError
              ? err.message
              : 'Could not reach the server. Check the connection and reload this page.',
        );
        setPhase('error');
      }
    })();
    return () => abort.abort();
    // Loading happens once per session id.
  }, [sessionId]);

  // First visit once the paper is on screen.
  useEffect(() => {
    if (phase === 'running') visit(indexRef.current);
  }, [phase]);

  // ── timer ─────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (phase !== 'running') return;
    let prev = clock.remainingSec();
    const id = setInterval(() => {
      const now = clock.remainingSec();
      setRemainingSec(now);
      const crossed = crossedWarning(prev, now);
      if (crossed !== null) setWarning(crossed);
      prev = now;
      if (now <= 0) void (async () => (await flush(), finish()))();
    }, 1000);
    return () => clearInterval(id);
  }, [clock, finish, flush, phase]);

  // ── heartbeat, replay on reconnect, evidence ──────────────────────────────

  useEffect(() => {
    if (phase !== 'running') return;

    const beat = async () => {
      await flush();
      try {
        const c = countStates(view?.questions ?? [], responsesRef.current);
        const reply = await examSession.heartbeat(sessionId, {
          answered: c.answered + c.answeredMarked,
          unanswered: c.notAnswered + c.notVisited + c.marked,
          marked: c.marked + c.answeredMarked,
        });
        clock.update(reply);
        if (typeof reply.securityEventCount === 'number') {
          setMonitoredEvents((n) => Math.max(n, reply.securityEventCount!));
        }
        if (reply.status !== 'IN_PROGRESS') void finish();
      } catch {
        // A missed heartbeat is not an error; the flush above already shows offline.
      }
    };
    const timer = setInterval(() => void beat(), HEARTBEAT_MS);

    const report = (type: string, details?: Record<string, unknown>) => {
      const now = Date.now();
      if (now - (lastEvent.current[type] ?? 0) < EVENT_THROTTLE_MS) return;
      lastEvent.current[type] = now;
      // The count the student sees goes up at once; the server's own count
      // (returned by the heartbeat) corrects it.
      setMonitoredEvents((n) => n + 1);
      void examSession.event(sessionId, type, details).catch(() => undefined);
    };
    const onOnline = () => {
      report('NETWORK_RECONNECT');
      void flush();
    };
    const onOffline = () => {
      setSync('offline');
      report('NETWORK_DISCONNECT');
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeunload', onUnload);
    const removeSignals = installSignals(report, sessionId);

    return () => {
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeunload', onUnload);
      removeSignals();
    };
  }, [clock, finish, flush, phase, sessionId, view?.questions]);

  // ── pushed from the server ────────────────────────────────────────────────

  useEffect(() => {
    if (phase !== 'running') return;
    return connectExamPush(sessionId, {
      // The paper is already locked on the server; this just stops the screen waiting.
      onEnded: () => void finish(),
      onClock: (c) => {
        clock.update(c);
        setRemainingSec(clock.remainingSec());
      },
      onMessage: setNotice,
    });
  }, [clock, finish, phase, sessionId]);

  // ── actions ───────────────────────────────────────────────────────────────

  const go = useCallback(
    (i: number): boolean => {
      if (!view || i < 0 || i >= view.questions.length) return false;
      if (!view.session.allowBackNavigation && i < indexRef.current) return false;
      setIndex(i);
      indexRef.current = i;
      visit(i);
      return true;
    },
    [view, visit],
  );

  const select = useCallback(
    (optionId: string) => {
      if (!current) return;
      const prev = responsesRef.current[current.paperQuestionId]?.selectedOptionIds ?? [];
      const selectedOptionIds =
        current.type === 'SINGLE_CORRECT'
          ? [optionId]
          : prev.includes(optionId)
            ? prev.filter((x) => x !== optionId)
            : [...prev, optionId];
      commit(current.paperQuestionId, { selectedOptionIds });
    },
    [commit, current],
  );

  const clear = useCallback(() => {
    if (current) commit(current.paperQuestionId, { selectedOptionIds: [] });
  }, [commit, current]);

  const toggleMark = useCallback(() => {
    if (!current) return;
    const state = responsesRef.current[current.paperQuestionId]?.state;
    commit(current.paperQuestionId, {
      marked: !(state === 'MARKED' || state === 'ANSWERED_MARKED'),
    });
  }, [commit, current]);

  const next = useCallback(() => {
    if (!view) return;
    // From the last question, stay put: the student submits from the palette.
    go(Math.min(indexRef.current + 1, view.questions.length - 1));
  }, [go, view]);

  const saveAndNext = useCallback(() => {
    // The answer is already queued as it was chosen; this records time spent and moves on.
    if (current) {
      const r = responsesRef.current[current.paperQuestionId];
      commit(current.paperQuestionId, { selectedOptionIds: r?.selectedOptionIds ?? [] });
    }
    next();
  }, [commit, current, next]);

  const markAndNext = useCallback(() => {
    if (current) commit(current.paperQuestionId, { marked: true });
    next();
  }, [commit, current, next]);

  const submit = useCallback(async () => {
    setSubmitError(null);
    setSubmitting(true);
    try {
      // Every answer must be on the server before the exam is closed. If it
      // cannot be reached, do not submit: the student keeps working and tries again.
      if (flushTimer.current) clearTimeout(flushTimer.current);
      const flushed = await flush();
      if (flushed.kind === 'offline' || flushed.kind === 'auth') {
        setSubmitError(
          'Your answers could not be sent because the server cannot be reached. They are saved on this computer. Check the connection and try again, or raise your hand.',
        );
        return;
      }
      if (flushed.kind !== 'ended') {
        await examSession.submit(sessionId);
        ended.current = false;
        await finish();
      }
    } catch (err) {
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : 'Could not submit. Check the connection and try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }, [finish, flush, sessionId]);

  const counts = useMemo(() => countStates(questions, responses), [questions, responses]);

  return {
    phase,
    error,
    view,
    summary,
    responses,
    index,
    remainingSec,
    sync,
    pendingCount,
    warning,
    submitError,
    submitting,
    monitoredEvents,
    notice,
    counts,
    actions: {
      select,
      clear,
      toggleMark,
      go,
      saveAndNext,
      markAndNext,
      submit,
      dismissWarning: () => setWarning(null),
      dismissNotice: () => setNotice(null),
    },
  };
}
