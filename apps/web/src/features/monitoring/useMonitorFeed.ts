import { useEffect, useReducer } from 'react';
import { io } from 'socket.io-client';
import { monitoring, type RosterRow } from '../../lib/endpoints';
import { feedReducer, initialFeed, type FeedAlert } from './monitorFeed';

/** How often to ask for a fresh roster while the live socket is not connected. */
const POLL_MS = 10_000;

/**
 * The live roster for one exam.
 *
 * It paints from an ordinary request first, then keeps itself current from the
 * `/monitor` socket. If the socket cannot connect, or drops, it polls the same
 * roster over plain HTTP until the socket is back, so the dashboard is never
 * left silently frozen showing a classroom as it was five minutes ago.
 */
export function useMonitorFeed(examId: string) {
  const [state, dispatch] = useReducer(feedReducer, initialFeed);

  useEffect(() => {
    let cancelled = false;
    let live = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const refresh = async () => {
      try {
        const { rows } = await monitoring.roster(examId);
        if (!cancelled) dispatch({ type: 'snapshot', rows });
      } catch {
        // Keep showing what we have; the next poll tries again.
      }
    };
    void refresh();

    const startPolling = () => {
      if (!pollTimer) pollTimer = setInterval(() => void refresh(), POLL_MS);
    };
    const stopPolling = () => {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
    };
    startPolling(); // until the socket proves itself

    const socket = io('/monitor', {
      withCredentials: true,
      transports: ['websocket', 'polling'],
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10_000,
    });

    const join = () =>
      socket.emit('join', { examId }, (ack: { ok: boolean }) => {
        if (cancelled) return;
        live = ack?.ok === true;
        dispatch({ type: 'live', live });
        if (live) stopPolling();
      });

    socket.on('connect', join);
    socket.on('disconnect', () => {
      live = false;
      dispatch({ type: 'live', live: false });
      startPolling();
    });
    socket.on('connect_error', () => {
      dispatch({ type: 'live', live: false });
      startPolling();
    });
    socket.on('roster:snapshot', (p: { rows: RosterRow[] }) =>
      dispatch({ type: 'snapshot', rows: p.rows }),
    );
    socket.on('roster:delta', (p: { rows: RosterRow[] }) =>
      dispatch({ type: 'delta', rows: p.rows }),
    );
    socket.on('session:disconnected', (p: { sessionId: string }) =>
      dispatch({ type: 'disconnected', sessionId: p.sessionId }),
    );
    socket.on('security:alert', (p: FeedAlert & { sessionId?: string | null }) =>
      dispatch({
        type: 'alert',
        alert: {
          id: p.id,
          type: p.type,
          severity: p.severity,
          studentCode: p.studentCode,
          name: p.name,
          at: p.at,
        },
      }),
    );

    return () => {
      cancelled = true;
      stopPolling();
      socket.removeAllListeners();
      socket.close();
    };
  }, [examId]);

  return state;
}
