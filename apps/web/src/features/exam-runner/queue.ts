import type { SaveResponseInput } from '@exam/shared';

/** A write the server has not yet acknowledged. */
export type PendingWrite = SaveResponseInput;

export interface SaveOutcome {
  paperQuestionId: string;
  status: 'applied' | 'duplicate' | 'stale' | 'invalid';
}

interface Persisted {
  /** Latest unacknowledged write per question. */
  pending: Record<string, PendingWrite>;
  /** Highest revision ever issued per question, so a reload never reuses one. */
  rev: Record<string, number>;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * The offline buffer.
 *
 * Every answer is mirrored here before it is sent, so a dropped connection, a
 * crashed tab or a restarted browser loses nothing: on reload the queue is read
 * back and replayed. Replay is safe because each write carries a revision the
 * server applies at most once (compare-and-set), which is why this class only
 * needs to be at-least-once.
 *
 * Only the newest write per question is kept. The server applies the highest
 * revision, so an older one still waiting is redundant, and the queue stays
 * small however long the student was offline.
 *
 * Storage can be unavailable (a locked-down browser, a full disk). Everything
 * then continues in memory: the exam still works, it just cannot survive a
 * reload until storage returns.
 */
export class WriteQueue {
  private state: Persisted = { pending: {}, rev: {} };
  private readonly key: string;
  /** Once cleared (the exam is over), nothing may write the buffer back. */
  private cleared = false;

  constructor(
    sessionId: string,
    private readonly store: Store | null = safeLocalStorage(),
  ) {
    this.key = `exam:${sessionId}:queue`;
    this.load();
  }

  private load(): void {
    try {
      const raw = this.store?.getItem(this.key);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Persisted;
      if (parsed && typeof parsed === 'object') {
        this.state = { pending: parsed.pending ?? {}, rev: parsed.rev ?? {} };
      }
    } catch {
      // A corrupt buffer is discarded rather than allowed to break the exam.
      this.state = { pending: {}, rev: {} };
    }
  }

  private save(): void {
    if (this.cleared) return;
    try {
      this.store?.setItem(this.key, JSON.stringify(this.state));
    } catch {
      // Out of space or blocked: carry on in memory.
    }
  }

  /** The next revision to use for a question, never repeating one already issued. */
  nextRevision(paperQuestionId: string, serverRevision: number): number {
    const next = Math.max(this.state.rev[paperQuestionId] ?? 0, serverRevision) + 1;
    this.state.rev[paperQuestionId] = next;
    this.save();
    return next;
  }

  enqueue(write: PendingWrite): void {
    const existing = this.state.pending[write.paperQuestionId];
    if (!existing || write.revision >= existing.revision) {
      this.state.pending[write.paperQuestionId] = write;
    }
    this.state.rev[write.paperQuestionId] = Math.max(
      this.state.rev[write.paperQuestionId] ?? 0,
      write.revision,
    );
    this.save();
  }

  /** Oldest-revision-first is irrelevant here: one entry per question, sent as a batch. */
  pending(): PendingWrite[] {
    return Object.values(this.state.pending);
  }

  get size(): number {
    return Object.keys(this.state.pending).length;
  }

  /**
   * Removes what the server has dealt with. An entry is removed only if it is
   * still the one that was sent: if the student changed their answer while the
   * request was in flight, the newer write stays queued.
   */
  acknowledge(sent: readonly PendingWrite[], outcomes: readonly SaveOutcome[]): void {
    const byId = new Map(outcomes.map((o) => [o.paperQuestionId, o]));
    for (const w of sent) {
      const outcome = byId.get(w.paperQuestionId);
      if (!outcome) continue; // no verdict: keep it and try again
      const queued = this.state.pending[w.paperQuestionId];
      if (queued && queued.revision === w.revision) delete this.state.pending[w.paperQuestionId];
    }
    this.save();
  }

  clear(): void {
    this.cleared = true;
    this.state = { pending: {}, rev: {} };
    try {
      this.store?.removeItem(this.key);
    } catch {
      // nothing to do
    }
  }
}

function safeLocalStorage(): Store | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
