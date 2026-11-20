import { io } from 'socket.io-client';
import type { SessionClock } from '@exam/shared';

export interface PushHandlers {
  /** The invigilator ended the exam, or it had already ended. */
  onEnded: (reason: 'force_submit' | 'terminated' | 'ended') => void;
  /** The server restated the clock (extra time was granted). */
  onClock: (clock: SessionClock) => void;
  /** A message from the invigilator. */
  onMessage: (text: string) => void;
}

/**
 * Listens on the server's `/exam` channel for what it needs to tell this screen
 * at once. It is deliberately one-way and deliberately optional: everything it
 * announces is already true in the database, and the 10-second heartbeat carries
 * the same status, so a student whose socket cannot connect (a proxy that drops
 * WebSockets, a flaky link) loses speed and nothing else.
 *
 * Returns a function that closes the connection.
 */
export function connectExamPush(sessionId: string, h: PushHandlers): () => void {
  const socket = io('/exam', {
    auth: { sessionId },
    withCredentials: true,
    // Polling first lets it work through a proxy that has not been set up for
    // WebSockets, then upgrades.
    transports: ['websocket', 'polling'],
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
  });

  socket.on('exam:force_submit', () => h.onEnded('force_submit'));
  socket.on('exam:terminated', () => h.onEnded('terminated'));
  socket.on('exam:ended', () => h.onEnded('ended'));
  socket.on('clock:sync', (c: SessionClock) => h.onClock(c));
  socket.on('admin:message', (m: { text?: string }) => {
    if (m?.text) h.onMessage(m.text);
  });
  // A refused connection (the session is not ours, or has ended) is not an error to show.
  socket.on('connect_error', () => undefined);

  return () => {
    socket.removeAllListeners();
    socket.close();
  };
}
