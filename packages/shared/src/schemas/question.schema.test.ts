import { describe, expect, it } from 'vitest';
import { createQuestionSchema, optionProblems } from './question.schema.js';

const opt = (body: string, isCorrect = false) => ({ body, isCorrect });
const base = { subjectId: 1, body: 'What is 2 + 2?' };

describe('optionProblems', () => {
  it('accepts a valid single-correct question', () => {
    expect(optionProblems('SINGLE_CORRECT', [opt('3'), opt('4', true)])).toEqual([]);
  });

  it('rejects fewer than two options', () => {
    expect(optionProblems('SINGLE_CORRECT', [opt('4', true)]).join()).toMatch(/at least 2/);
  });

  it('rejects zero or several correct options for single-correct', () => {
    expect(optionProblems('SINGLE_CORRECT', [opt('a'), opt('b')]).join()).toMatch(/exactly 1/);
    expect(optionProblems('SINGLE_CORRECT', [opt('a', true), opt('b', true)]).join()).toMatch(
      /exactly 1/,
    );
  });

  it('allows several correct options for multi-correct but not none', () => {
    expect(optionProblems('MULTI_CORRECT', [opt('a', true), opt('b', true)])).toEqual([]);
    expect(optionProblems('MULTI_CORRECT', [opt('a'), opt('b')]).join()).toMatch(/at least 1/);
  });

  it('rejects duplicate option text regardless of case or padding', () => {
    expect(optionProblems('SINGLE_CORRECT', [opt('Four', true), opt(' four ')]).join()).toMatch(
      /identical/,
    );
  });

  it('rejects more than eight options', () => {
    const nine = Array.from({ length: 9 }, (_, i) => opt(`o${i}`, i === 0));
    expect(optionProblems('SINGLE_CORRECT', nine).join()).toMatch(/at most 8/);
  });
});

describe('createQuestionSchema', () => {
  it('applies defaults and accepts a valid question', () => {
    const r = createQuestionSchema.parse({ ...base, options: [opt('3'), opt('4', true)] });
    expect(r).toMatchObject({ type: 'SINGLE_CORRECT', difficulty: 'MEDIUM', defaultMarks: 4 });
  });

  it('reports option problems on the options path', () => {
    const r = createQuestionSchema.safeParse({ ...base, options: [opt('3'), opt('4')] });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.path).toEqual(['options']);
  });

  it('rejects zero marks and a negative penalty', () => {
    const options = [opt('3'), opt('4', true)];
    expect(createQuestionSchema.safeParse({ ...base, options, defaultMarks: 0 }).success).toBe(
      false,
    );
    expect(
      createQuestionSchema.safeParse({ ...base, options, defaultNegativeMarks: -1 }).success,
    ).toBe(false);
  });
});
