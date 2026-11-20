import { describe, expect, it } from 'vitest';
import { parseQuestionRow } from './question-import.js';

const good = {
  subject_code: 'phy',
  question: 'What is 2 + 2?',
  option_a: '3',
  option_b: '4',
  correct: 'B',
};

function problemsOf(raw: Record<string, string>) {
  const r = parseQuestionRow(raw);
  if (r.ok) throw new Error('expected the row to be rejected');
  return r.problems;
}

describe('parseQuestionRow', () => {
  it('accepts a minimal row, infers the type and fills defaults', () => {
    const r = parseQuestionRow(good);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.draft.subjectCode).toBe('PHY');
      expect(r.draft.question.type).toBe('SINGLE_CORRECT');
      expect(r.draft.question.difficulty).toBe('MEDIUM');
      expect(r.draft.question.defaultMarks).toBe(4);
      expect(r.draft.question.options.map((o) => o.isCorrect)).toEqual([false, true]);
    }
  });

  it('infers multi-correct from several letters', () => {
    const r = parseQuestionRow({ ...good, option_c: '5', correct: 'A;C' });
    expect(r.ok && r.draft.question.type).toBe('MULTI_CORRECT');
  });

  it('reads LaTeX and quotes untouched', () => {
    const r = parseQuestionRow({ ...good, question: 'Find $x^2$ if "x" = 3' });
    expect(r.ok && r.draft.question.body).toBe('Find $x^2$ if "x" = 3');
  });

  it.each([
    ['missing subject', { subject_code: '' }, 'subject_code'],
    ['no correct answer', { correct: '' }, 'correct'],
    ['correct letter that is not an option', { correct: 'D' }, 'correct'],
    ['unknown type', { type: 'TRUEFALSE' }, 'type'],
    ['gap between options', { option_c: '', option_d: 'x' }, 'option_d'],
    ['zero marks', { marks: '0' }, 'marks'],
    ['negative penalty', { negative_marks: '-1' }, 'negative_marks'],
    ['unknown difficulty', { difficulty: 'IMPOSSIBLE' }, 'difficulty'],
    ['empty question', { question: '' }, 'question'],
  ])('rejects %s and names the column', (_label, patch, field) => {
    expect(problemsOf({ ...good, ...patch }).map((p) => p.field)).toContain(field);
  });

  it('rejects two correct letters on an explicitly single-correct row', () => {
    const p = problemsOf({ ...good, type: 'SINGLE', correct: 'A;B' });
    expect(p.some((x) => /exactly 1/.test(x.message))).toBe(true);
  });

  it('rejects fewer than two options', () => {
    const p = problemsOf({ ...good, option_b: '', correct: 'A' });
    expect(p.some((x) => /at least 2/.test(x.message))).toBe(true);
  });

  it('rejects identical option text', () => {
    const p = problemsOf({ ...good, option_a: 'Four', option_b: 'four', correct: 'A' });
    expect(p.some((x) => /identical/.test(x.message))).toBe(true);
  });
});
