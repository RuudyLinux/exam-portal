/* eslint-disable no-restricted-syntax --
 * The fixture is a stored snapshot, which contains the answer key; the test proves
 * the serializer removes it. */
import { describe, expect, it } from 'vitest';
import { serializePaperForStudent, type StoredPaperQuestion } from './paper.serializer';

const row = (position: number, over: Partial<StoredPaperQuestion> = {}): StoredPaperQuestion => ({
  id: BigInt(100 + position),
  position,
  marks: 4,
  negativeMarks: 1,
  optionOrder: [13n, 11n, 14n, 12n],
  snapshot: {
    body: 'What is $2+2$?',
    imagePath: null,
    explanation: 'SECRET EXPLANATION',
    type: 'SINGLE_CORRECT',
    difficulty: 'EASY',
    subject: { id: 1, code: 'MTH', name: 'Maths' },
    chapterId: 5,
    topicId: null,
    version: 3,
    hint: 'SECRET HINT added later by someone',
    options: [
      { id: '11', body: 'three', imagePath: null, isCorrect: false },
      { id: '12', body: 'four', imagePath: null, isCorrect: true },
      { id: '13', body: 'five', imagePath: null, isCorrect: false },
      { id: '14', body: 'six', imagePath: null, isCorrect: false },
    ],
    correctOptionIds: ['12'],
  },
  ...over,
});

describe('serializePaperForStudent', () => {
  it('never exposes the answer key, the explanation or any unlisted snapshot field', () => {
    const json = JSON.stringify(serializePaperForStudent([row(1), row(2)]));

    for (const forbidden of [
      'isCorrect',
      'correctOptionIds',
      'explanation',
      'SECRET',
      'hint',
      'difficulty',
      'version',
    ]) {
      expect(json).not.toContain(forbidden);
    }
  });

  it('exposes exactly the documented question and option fields', () => {
    const [q] = serializePaperForStudent([row(1)]);
    expect(Object.keys(q!).sort()).toEqual(
      [
        'body',
        'imagePath',
        'marks',
        'negativeMarks',
        'options',
        'paperQuestionId',
        'position',
        'subject',
        'type',
      ].sort(),
    );
    for (const o of q!.options) expect(Object.keys(o).sort()).toEqual(['body', 'id', 'imagePath']);
  });

  it("returns options in the student's stored order, not the question's", () => {
    const [q] = serializePaperForStudent([row(1)]);
    expect(q!.options.map((o) => o.id)).toEqual(['13', '11', '14', '12']);
  });

  it('orders questions by position and stringifies ids', () => {
    const out = serializePaperForStudent([row(3), row(1), row(2)]);
    expect(out.map((q) => q.position)).toEqual([1, 2, 3]);
    expect(out[0]!.paperQuestionId).toBe('101');
  });

  it('carries frozen marks as numbers', () => {
    const [q] = serializePaperForStudent([row(1, { marks: '2.50', negativeMarks: '0.50' })]);
    expect(q).toMatchObject({ marks: 2.5, negativeMarks: 0.5 });
  });

  it('fails loudly on a stored order that names a missing option', () => {
    expect(() => serializePaperForStudent([row(1, { optionOrder: [11n, 99n] })])).toThrow(
      /missing/,
    );
  });
});
