import { describe, expect, it, vi } from 'vitest';
import type { StudentQuestion, StudentResponseState } from '@exam/shared';

import { ApiError } from '../../lib/api';
import { ClockSync, crossedWarning, formatRemaining, timerLevel } from './clock';
import { WriteQueue, type PendingWrite } from './queue';
import { applyAnswer, countStates, mergeServer, toMap } from './responses';
import { flushQueue, type BulkResult } from './sync';

/** An in-memory stand-in for localStorage that can be shared between "tabs" or "reloads". */
const memoryStore = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
};

const write = (pq: string, revision: number, selected: string[] = ['1']): PendingWrite => ({
  paperQuestionId: pq,
  selectedOptionIds: selected,
  marked: false,
  revision,
  timeSpentMs: 1000,
});

describe('WriteQueue', () => {
  it('survives a reload: a new instance reads back what the old one buffered', () => {
    const store = memoryStore();
    const a = new WriteQueue('s1', store);
    a.enqueue(write('10', 1));
    a.enqueue(write('11', 1));

    const afterReload = new WriteQueue('s1', store);
    expect(
      afterReload
        .pending()
        .map((w) => w.paperQuestionId)
        .sort(),
    ).toEqual(['10', '11']);
  });

  it('keeps only the newest write per question, however many were made offline', () => {
    const q = new WriteQueue('s1', memoryStore());
    for (let rev = 1; rev <= 50; rev++) q.enqueue(write('10', rev, [String(rev)]));
    expect(q.size).toBe(1);
    expect(q.pending()[0]).toMatchObject({ revision: 50, selectedOptionIds: ['50'] });
  });

  it('never lets an older write replace a newer one', () => {
    const q = new WriteQueue('s1', memoryStore());
    q.enqueue(write('10', 5));
    q.enqueue(write('10', 3));
    expect(q.pending()[0]!.revision).toBe(5);
  });

  it('issues rising revisions, and never reuses one after a reload', () => {
    const store = memoryStore();
    const a = new WriteQueue('s1', store);
    expect(a.nextRevision('10', 0)).toBe(1);
    expect(a.nextRevision('10', 0)).toBe(2);

    const b = new WriteQueue('s1', store);
    expect(b.nextRevision('10', 0)).toBe(3);
    // And it jumps past anything the server already has.
    expect(b.nextRevision('10', 9)).toBe(10);
  });

  it('keeps sessions apart', () => {
    const store = memoryStore();
    new WriteQueue('s1', store).enqueue(write('10', 1));
    expect(new WriteQueue('s2', store).size).toBe(0);
  });

  it('removes an entry on a verdict, but keeps a newer answer made while the request was in flight', () => {
    const q = new WriteQueue('s1', memoryStore());
    const sent = write('10', 1);
    q.enqueue(sent);
    q.enqueue(write('10', 2, ['2'])); // the student changed their mind mid-request

    q.acknowledge([sent], [{ paperQuestionId: '10', status: 'applied' }]);
    expect(q.pending()).toEqual([expect.objectContaining({ revision: 2 })]);
  });

  it('keeps an entry that got no verdict', () => {
    const q = new WriteQueue('s1', memoryStore());
    const w = write('10', 1);
    q.enqueue(w);
    q.acknowledge([w], []);
    expect(q.size).toBe(1);
  });

  it('stays cleared: a late acknowledgement cannot write the buffer back', () => {
    const store = memoryStore();
    const q = new WriteQueue('s1', store);
    const w = write('10', 1);
    q.enqueue(w);
    q.clear();
    q.acknowledge([w], [{ paperQuestionId: '10', status: 'applied' }]);
    q.enqueue(write('11', 1));
    expect(store.getItem('exam:s1:queue')).toBeNull();
  });

  it('carries on in memory when storage throws, and recovers from a corrupt buffer', () => {
    const broken = {
      getItem: () => '{not json',
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => undefined,
    };
    const q = new WriteQueue('s1', broken);
    expect(q.size).toBe(0);
    q.enqueue(write('10', 1));
    expect(q.size).toBe(1);

    const none = new WriteQueue('s1', null);
    none.enqueue(write('10', 1));
    expect(none.size).toBe(1);
  });
});

describe('flushQueue', () => {
  const ok = (writes: PendingWrite[]): { results: BulkResult[] } => ({
    results: writes.map((w) => ({ paperQuestionId: w.paperQuestionId, status: 'applied' })),
  });

  it('does nothing when there is nothing to send', async () => {
    const send = vi.fn();
    expect(await flushQueue(new WriteQueue('s', memoryStore()), send)).toEqual({ kind: 'idle' });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends the buffer and empties it on acknowledgement', async () => {
    const q = new WriteQueue('s', memoryStore());
    q.enqueue(write('10', 1));
    q.enqueue(write('11', 1));
    const result = await flushQueue(q, async (w) => ok(w));
    expect(result).toMatchObject({ kind: 'ok', sent: 2 });
    expect(q.size).toBe(0);
  });

  it('keeps everything and reports offline when the network is down', async () => {
    const q = new WriteQueue('s', memoryStore());
    q.enqueue(write('10', 1));
    const result = await flushQueue(q, async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(result).toEqual({ kind: 'offline' });
    expect(q.size).toBe(1);
  });

  it('treats a server error like a dropped connection and retries later', async () => {
    const q = new WriteQueue('s', memoryStore());
    q.enqueue(write('10', 1));
    const result = await flushQueue(q, async () => {
      throw new ApiError('INTERNAL_ERROR', 'boom', 503);
    });
    expect(result).toEqual({ kind: 'offline' });
    expect(q.size).toBe(1);
  });

  it('reconnect after an outage: the replay lands once, and a second replay is harmless', async () => {
    const q = new WriteQueue('s', memoryStore());
    for (const pq of ['10', '11', '12']) q.enqueue(write(pq, 1));

    let up = false;
    const server = new Map<string, number>();
    const send = async (writes: PendingWrite[]) => {
      if (!up) throw new TypeError('Failed to fetch');
      return {
        results: writes.map((w): BulkResult => {
          const have = server.get(w.paperQuestionId) ?? 0;
          if (w.revision > have) {
            server.set(w.paperQuestionId, w.revision);
            return { paperQuestionId: w.paperQuestionId, status: 'applied' };
          }
          return { paperQuestionId: w.paperQuestionId, status: 'duplicate' };
        }),
      };
    };

    expect((await flushQueue(q, send)).kind).toBe('offline');
    expect(q.size).toBe(3); // nothing lost while the cable was out

    up = true;
    expect((await flushQueue(q, send)).kind).toBe('ok');
    expect(q.size).toBe(0);
    expect([...server.entries()].sort()).toEqual([
      ['10', 1],
      ['11', 1],
      ['12', 1],
    ]);
  });

  it('returns the server copy of a stale write so the screen can adopt it', async () => {
    const q = new WriteQueue('s', memoryStore());
    q.enqueue(write('10', 1, ['1']));
    const current: StudentResponseState = {
      paperQuestionId: '10',
      selectedOptionIds: ['3'],
      state: 'ANSWERED',
      revision: 4,
      timeSpentMs: 0,
    };
    const result = await flushQueue(q, async () => ({
      results: [{ paperQuestionId: '10', status: 'stale', current }],
    }));
    expect(result).toMatchObject({ kind: 'ok', corrections: [current] });
    expect(q.size).toBe(0);
  });

  it.each(['SESSION_EXPIRED', 'SESSION_ALREADY_SUBMITTED', 'SESSION_TERMINATED'])(
    'reports the session as over on %s',
    async (code) => {
      const q = new WriteQueue('s', memoryStore());
      q.enqueue(write('10', 1));
      const result = await flushQueue(q, async () => {
        throw new ApiError(code, 'over', 409);
      });
      expect(result).toEqual({ kind: 'ended', code });
    },
  );

  it('reports a lost login and keeps the answers for after signing back in', async () => {
    const q = new WriteQueue('s', memoryStore());
    q.enqueue(write('10', 1));
    const result = await flushQueue(q, async () => {
      throw new ApiError('NOT_AUTHENTICATED', 'sign in', 401);
    });
    expect(result).toEqual({ kind: 'auth' });
    expect(q.size).toBe(1);
  });

  it('splits a very large buffer into batches within the server limit', async () => {
    const q = new WriteQueue('s', memoryStore());
    for (let i = 0; i < 650; i++) q.enqueue(write(String(i), 1));
    const sizes: number[] = [];
    await flushQueue(q, async (w) => {
      sizes.push(w.length);
      return ok(w);
    });
    expect(sizes).toEqual([300, 300, 50]);
    expect(q.size).toBe(0);
  });
});

describe('ClockSync', () => {
  it('counts down against the server, not the browser clock', () => {
    const clock = new ClockSync();
    // The browser's clock is 10 minutes fast: it thinks it is 12:10 when the server says 12:00.
    const localNow = Date.parse('2026-01-01T12:10:00Z');
    clock.update({ serverNow: '2026-01-01T12:00:00Z', endsAt: '2026-01-01T13:00:00Z' }, localNow);

    expect(clock.remainingSec(localNow)).toBe(3600);
    expect(clock.remainingSec(localNow + 90_000)).toBe(3510);
  });

  it('never goes below zero, and is zero before any sync', () => {
    const clock = new ClockSync();
    expect(clock.remainingSec()).toBe(0);
    clock.update({ serverNow: '2026-01-01T12:00:00Z', endsAt: '2026-01-01T12:00:10Z' }, 0);
    expect(clock.remainingSec(60_000)).toBe(0);
  });

  it('corrects itself on the next sync', () => {
    const clock = new ClockSync();
    clock.update({ serverNow: '2026-01-01T12:00:00Z', endsAt: '2026-01-01T13:00:00Z' }, 1000);
    clock.update({ serverNow: '2026-01-01T12:30:00Z', endsAt: '2026-01-01T13:00:00Z' }, 2000);
    expect(clock.remainingSec(2000)).toBe(1800);
  });

  it('formats and colours the countdown', () => {
    expect(formatRemaining(3725)).toBe('01:02:05');
    expect(formatRemaining(-5)).toBe('00:00:00');
    expect(timerLevel(20 * 60)).toBe('normal');
    expect(timerLevel(5 * 60)).toBe('warning');
    expect(timerLevel(60)).toBe('critical');
  });

  it('announces each warning threshold once', () => {
    expect(crossedWarning(16 * 60, 15 * 60)).toBe(15);
    expect(crossedWarning(15 * 60, 14 * 60)).toBeNull();
    expect(crossedWarning(6 * 60, 5 * 60)).toBe(5);
    expect(crossedWarning(61, 60)).toBe(1);
    expect(crossedWarning(30, 29)).toBeNull();
  });
});

describe('responses', () => {
  const q = (id: string): StudentQuestion => ({
    paperQuestionId: id,
    position: Number(id),
    type: 'SINGLE_CORRECT',
    body: 'b',
    imagePath: null,
    marks: 4,
    negativeMarks: 1,
    subject: { id: 1, code: 'S', name: 'S' },
    options: [],
  });
  const state = (
    id: string,
    s: StudentResponseState['state'],
    revision = 0,
  ): StudentResponseState => ({
    paperQuestionId: id,
    selectedOptionIds: s === 'ANSWERED' || s === 'ANSWERED_MARKED' ? ['1'] : [],
    state: s,
    revision,
    timeSpentMs: 0,
  });

  it('derives the palette state as the server does', () => {
    let map = toMap([state('1', 'NOT_VISITED')]);
    ({ next: map } = applyAnswer(map, '1', { selectedOptionIds: ['2'] }, 1, 500));
    expect(map['1']!.state).toBe('ANSWERED');
    ({ next: map } = applyAnswer(map, '1', { marked: true }, 2, 900));
    expect(map['1']!.state).toBe('ANSWERED_MARKED');
    ({ next: map } = applyAnswer(map, '1', { selectedOptionIds: [] }, 3, 1200));
    expect(map['1']!.state).toBe('MARKED');
    ({ next: map } = applyAnswer(map, '1', { marked: false }, 4, 1300));
    expect(map['1']!.state).toBe('NOT_ANSWERED');
  });

  it('keeps time spent monotonic', () => {
    let map = toMap([{ ...state('1', 'NOT_ANSWERED'), timeSpentMs: 5000 }]);
    ({ next: map } = applyAnswer(map, '1', { selectedOptionIds: ['1'] }, 1, 100));
    expect(map['1']!.timeSpentMs).toBe(5000);
  });

  it('counts each palette state', () => {
    const map = toMap([
      state('1', 'ANSWERED'),
      state('2', 'NOT_ANSWERED'),
      state('3', 'MARKED'),
      state('4', 'ANSWERED_MARKED'),
    ]);
    expect(countStates([q('1'), q('2'), q('3'), q('4'), q('5')], map)).toEqual({
      total: 5,
      answered: 1,
      notAnswered: 1,
      marked: 1,
      answeredMarked: 1,
      notVisited: 1,
    });
  });

  it('merges the server copy, keeping the newer revision per question', () => {
    const local = toMap([state('1', 'ANSWERED', 5), state('2', 'NOT_ANSWERED', 1)]);
    const merged = mergeServer(local, [state('1', 'NOT_ANSWERED', 2), state('2', 'ANSWERED', 3)]);
    expect(merged['1']!.revision).toBe(5); // local is newer
    expect(merged['2']!.revision).toBe(3); // server is newer
  });
});
