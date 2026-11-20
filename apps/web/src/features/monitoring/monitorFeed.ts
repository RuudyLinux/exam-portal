import type { RosterRow, RosterSummary } from '../../lib/endpoints';

export interface FeedAlert {
  id: string;
  type: string;
  severity: 'WARNING' | 'CRITICAL';
  studentCode: string | null;
  name: string | null;
  at: string;
}

export interface FeedState {
  rows: Record<string, RosterRow>;
  alerts: FeedAlert[];
  /** Whether the live socket is connected. Without it the dashboard polls instead. */
  live: boolean;
  /** Set once a first snapshot of any kind has arrived. */
  ready: boolean;
}

export const initialFeed: FeedState = { rows: {}, alerts: [], live: false, ready: false };

const MAX_ALERTS = 50;

export type FeedAction =
  | { type: 'snapshot'; rows: RosterRow[] }
  | { type: 'delta'; rows: RosterRow[] }
  | { type: 'disconnected'; sessionId: string }
  | { type: 'alert'; alert: FeedAlert }
  | { type: 'live'; live: boolean };

const byId = (rows: readonly RosterRow[]): Record<string, RosterRow> =>
  Object.fromEntries(rows.map((r) => [r.studentId, r]));

/**
 * The dashboard's state, as a pure function of what the server has told it.
 *
 * A snapshot replaces everything (it is also what polling delivers, so a lost
 * socket heals itself at the next poll). A delta changes only the rows it
 * carries. `disconnected` applies the 20-second verdict the instant the server
 * announces it, ahead of the batched row update that will confirm it.
 */
export function feedReducer(state: FeedState, action: FeedAction): FeedState {
  switch (action.type) {
    case 'snapshot':
      return { ...state, rows: byId(action.rows), ready: true };
    case 'delta':
      return { ...state, rows: { ...state.rows, ...byId(action.rows) }, ready: true };
    case 'disconnected': {
      const row = Object.values(state.rows).find((r) => r.sessionId === action.sessionId);
      if (!row || row.status !== 'CONNECTED') return state;
      return {
        ...state,
        rows: { ...state.rows, [row.studentId]: { ...row, status: 'DISCONNECTED' } },
      };
    }
    case 'alert':
      if (state.alerts.some((a) => a.id === action.alert.id)) return state;
      return { ...state, alerts: [action.alert, ...state.alerts].slice(0, MAX_ALERTS) };
    case 'live':
      return { ...state, live: action.live };
  }
}

export function summarizeRows(rows: readonly RosterRow[]): RosterSummary {
  const finished = ['SUBMITTED', 'AUTO_SUBMITTED', 'TERMINATED', 'ABANDONED'];
  return {
    total: rows.length,
    notStarted: rows.filter((r) => r.status === 'NOT_STARTED').length,
    connected: rows.filter((r) => r.status === 'CONNECTED').length,
    disconnected: rows.filter((r) => r.status === 'DISCONNECTED').length,
    finished: rows.filter((r) => finished.includes(r.status)).length,
  };
}

export interface RowFilter {
  status: string;
  batch: string;
  q: string;
}

/**
 * Filtering happens here, on what the socket already delivered, so a changed
 * filter is instant and costs the server nothing. Rows needing attention (a
 * dropped connection, security events) sort to the top, because that is what an
 * invigilator scanning 300 names is looking for.
 */
export function visibleRows(rows: readonly RosterRow[], f: RowFilter): RosterRow[] {
  const q = f.q.trim().toLowerCase();
  return rows
    .filter((r) => {
      if (f.status === 'ACTIVE' && r.status !== 'CONNECTED' && r.status !== 'DISCONNECTED')
        return false;
      if (f.status && f.status !== 'ACTIVE' && r.status !== f.status) return false;
      if (f.batch && r.batch !== f.batch) return false;
      if (q && !r.studentCode.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q))
        return false;
      return true;
    })
    .sort((a, b) => attention(b) - attention(a) || a.studentCode.localeCompare(b.studentCode));
}

const attention = (r: RosterRow): number =>
  (r.status === 'DISCONNECTED' ? 100 : 0) + Math.min(r.securityEvents, 50);
