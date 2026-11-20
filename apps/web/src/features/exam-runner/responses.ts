import {
  deriveResponseState,
  type ResponseState,
  type StudentQuestion,
  type StudentResponseState,
} from '@exam/shared';

export type ResponseMap = Record<string, StudentResponseState>;

export const toMap = (responses: readonly StudentResponseState[]): ResponseMap =>
  Object.fromEntries(responses.map((r) => [r.paperQuestionId, r]));

/**
 * Applies a student action locally, deriving the palette state the same way the
 * server will, so the palette is right instantly and agrees once synced.
 */
export function applyAnswer(
  responses: ResponseMap,
  paperQuestionId: string,
  patch: { selectedOptionIds?: string[]; marked?: boolean },
  revision: number,
  timeSpentMs: number,
): { next: ResponseMap; entry: StudentResponseState } {
  const prev = responses[paperQuestionId];
  const selectedOptionIds = patch.selectedOptionIds ?? prev?.selectedOptionIds ?? [];
  const marked =
    patch.marked ?? (prev ? prev.state === 'MARKED' || prev.state === 'ANSWERED_MARKED' : false);

  const entry: StudentResponseState = {
    paperQuestionId,
    selectedOptionIds,
    state: deriveResponseState(selectedOptionIds.length, marked),
    revision,
    timeSpentMs: Math.max(prev?.timeSpentMs ?? 0, timeSpentMs),
  };
  return { next: { ...responses, [paperQuestionId]: entry }, entry };
}

export interface PaletteCounts {
  total: number;
  answered: number;
  notAnswered: number;
  marked: number;
  answeredMarked: number;
  notVisited: number;
}

export function countStates(
  questions: readonly StudentQuestion[],
  responses: ResponseMap,
): PaletteCounts {
  const counts: PaletteCounts = {
    total: questions.length,
    answered: 0,
    notAnswered: 0,
    marked: 0,
    answeredMarked: 0,
    notVisited: 0,
  };
  for (const q of questions) {
    const state: ResponseState = responses[q.paperQuestionId]?.state ?? 'NOT_VISITED';
    if (state === 'ANSWERED') counts.answered++;
    else if (state === 'NOT_ANSWERED') counts.notAnswered++;
    else if (state === 'MARKED') counts.marked++;
    else if (state === 'ANSWERED_MARKED') counts.answeredMarked++;
    else counts.notVisited++;
  }
  return counts;
}

/** Merges the server's copy into local state, keeping whichever is newer per question. */
export function mergeServer(
  local: ResponseMap,
  server: readonly StudentResponseState[],
): ResponseMap {
  const out = { ...local };
  for (const s of server) {
    const mine = out[s.paperQuestionId];
    if (!mine || s.revision >= mine.revision) out[s.paperQuestionId] = s;
  }
  return out;
}
