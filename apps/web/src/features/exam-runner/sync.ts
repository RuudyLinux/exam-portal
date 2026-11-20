import { BULK_RESPONSE_LIMIT, type StudentResponseState } from '@exam/shared';
import { ApiError } from '../../lib/api';
import type { PendingWrite, SaveOutcome, WriteQueue } from './queue';

export interface BulkResult extends SaveOutcome {
  current?: StudentResponseState;
}

export type FlushResult =
  | { kind: 'idle' }
  | { kind: 'ok'; sent: number; corrections: StudentResponseState[] }
  /** Network down or server unreachable: the queue is intact and will be retried. */
  | { kind: 'offline' }
  /** The session is over; nothing more can be written. */
  | { kind: 'ended'; code: string }
  /** Signed out elsewhere or the session cookie expired. The queue is kept. */
  | { kind: 'auth' };

const ENDED_CODES = new Set(['SESSION_EXPIRED', 'SESSION_ALREADY_SUBMITTED', 'SESSION_TERMINATED']);

/**
 * Sends everything unacknowledged and records what the server said.
 *
 * At-least-once is enough, because the server applies each revision at most
 * once: a request whose reply was lost is simply sent again next time, and
 * answered "duplicate". The queue is only emptied on an explicit verdict, never
 * on the mere absence of an error.
 *
 * `corrections` are the server's copies of anything it refused as stale: the
 * server had something newer (another tab, or a replay that overtook this one),
 * and the screen should show that rather than a version that was never kept.
 */
export async function flushQueue(
  queue: WriteQueue,
  send: (writes: PendingWrite[]) => Promise<{ results: BulkResult[] }>,
): Promise<FlushResult> {
  const pending = queue.pending();
  if (pending.length === 0) return { kind: 'idle' };

  const corrections: StudentResponseState[] = [];
  let sent = 0;

  try {
    for (let i = 0; i < pending.length; i += BULK_RESPONSE_LIMIT) {
      const batch = pending.slice(i, i + BULK_RESPONSE_LIMIT);
      const { results } = await send(batch);
      queue.acknowledge(batch, results);
      sent += batch.length;
      for (const r of results) if (r.status === 'stale' && r.current) corrections.push(r.current);
    }
    return { kind: 'ok', sent, corrections };
  } catch (err) {
    if (err instanceof ApiError) {
      if (ENDED_CODES.has(err.code)) return { kind: 'ended', code: err.code };
      if (err.status === 401 || err.status === 403) return { kind: 'auth' };
      // A 5xx or anything unexpected is treated like a dropped connection.
    }
    return { kind: 'offline' };
  }
}
