import { createQuestionSchema, type CreateQuestionInput } from './question.schema.js';

/** Columns of questions.csv, in template order. Option columns run A to F. */
export const OPTION_LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;

export const QUESTION_IMPORT_COLUMNS = [
  'subject_code',
  'chapter',
  'topic',
  'type',
  'difficulty',
  'question',
  ...OPTION_LETTERS.map((l) => `option_${l}`),
  'correct',
  'explanation',
  'marks',
  'negative_marks',
  'image',
] as const;

export interface RowProblem {
  field: string;
  message: string;
}

export interface QuestionRowDraft {
  subjectCode: string;
  chapter: string | null;
  topic: string | null;
  /** File name inside the ZIP's images/ folder, if the row references one. */
  image: string | null;
  /** Everything except subjectId, which is resolved against the database. */
  question: Omit<CreateQuestionInput, 'subjectId' | 'chapterId' | 'topicId'>;
}

export type QuestionRowResult =
  { ok: true; draft: QuestionRowDraft } | { ok: false; problems: RowProblem[] };

const TYPE_ALIASES: Record<string, 'SINGLE_CORRECT' | 'MULTI_CORRECT'> = {
  SINGLE: 'SINGLE_CORRECT',
  SINGLE_CORRECT: 'SINGLE_CORRECT',
  MULTI: 'MULTI_CORRECT',
  MULTIPLE: 'MULTI_CORRECT',
  MULTI_CORRECT: 'MULTI_CORRECT',
};

/** Zod path to the CSV column the author should look at. */
const FIELD_FOR_PATH: Record<string, string> = {
  body: 'question',
  explanation: 'explanation',
  defaultMarks: 'marks',
  defaultNegativeMarks: 'negative_marks',
  difficulty: 'difficulty',
  type: 'type',
};

/**
 * Turns one CSV row into a validated question draft, or a list of row-level
 * problems naming the column to fix.
 *
 * Pure and database-free on purpose: the importer calls it for every row, and
 * it reuses `createQuestionSchema`, so a bulk-imported question obeys exactly
 * the rules the editor enforces.
 */
export function parseQuestionRow(raw: Record<string, string | undefined>): QuestionRowResult {
  const get = (k: string): string => (raw[k] ?? '').trim();
  const problems: RowProblem[] = [];

  const subjectCode = get('subject_code');
  if (!subjectCode) problems.push({ field: 'subject_code', message: 'Subject code is required.' });

  // Options: A..F, contiguous from A. A gap is almost always a typo, and
  // silently closing it would shift which letter means which answer.
  const optionTexts: string[] = [];
  let sawGap = false;
  OPTION_LETTERS.forEach((letter, i) => {
    const text = get(`option_${letter}`);
    if (text) {
      if (sawGap) {
        problems.push({
          field: `option_${letter}`,
          message: `option_${letter} is filled but an earlier option is empty.`,
        });
      }
      optionTexts[i] = text;
    } else if (optionTexts.length === i) {
      sawGap = true;
    }
  });

  if (optionTexts.filter((t) => t !== undefined).length < 2) {
    problems.push({ field: 'option_b', message: 'A question needs at least 2 options.' });
  }

  // The answer key: "B" or "A;C".
  const correctLetters = new Set<number>();
  const correctRaw = get('correct');
  if (!correctRaw) {
    problems.push({
      field: 'correct',
      message: 'Correct answer is required (for example B, or A;C).',
    });
  } else {
    for (const token of correctRaw.split(/[;,|\s]+/).filter(Boolean)) {
      const idx = OPTION_LETTERS.indexOf(token.toLowerCase() as (typeof OPTION_LETTERS)[number]);
      if (idx === -1 || !optionTexts[idx]) {
        problems.push({
          field: 'correct',
          message: `"${token}" does not match a filled option.`,
        });
      } else {
        correctLetters.add(idx);
      }
    }
  }

  let type: 'SINGLE_CORRECT' | 'MULTI_CORRECT';
  const typeRaw = get('type');
  if (typeRaw) {
    const resolved = TYPE_ALIASES[typeRaw.toUpperCase()];
    if (!resolved) {
      problems.push({ field: 'type', message: `Unknown type "${typeRaw}". Use SINGLE or MULTI.` });
    }
    type = resolved ?? 'SINGLE_CORRECT';
  } else {
    // Inferred from the key, so a single-answer sheet needs no type column.
    type = correctLetters.size > 1 ? 'MULTI_CORRECT' : 'SINGLE_CORRECT';
  }

  const difficultyRaw = get('difficulty').toUpperCase();

  if (problems.length > 0) return { ok: false, problems };

  const parsed = createQuestionSchema.safeParse({
    subjectId: 1, // placeholder; the real id is resolved from subject_code
    type,
    difficulty: difficultyRaw || undefined,
    body: get('question'),
    explanation: get('explanation') || undefined,
    defaultMarks: get('marks') || undefined,
    defaultNegativeMarks: get('negative_marks') || undefined,
    options: optionTexts
      .map((body, i) => ({ body, isCorrect: correctLetters.has(i) }))
      .filter((o) => o.body !== undefined),
  });

  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((issue) => {
        const head = String(issue.path[0] ?? '');
        if (head === 'options') {
          // Count and key problems belong to the answer key, not to one option.
          const idx = issue.path[1];
          return {
            field: typeof idx === 'number' ? `option_${OPTION_LETTERS[idx]}` : 'correct',
            message: issue.message,
          };
        }
        return { field: FIELD_FOR_PATH[head] ?? head, message: issue.message };
      }),
    };
  }

  const { subjectId, chapterId, topicId, ...question } = parsed.data;
  void subjectId;
  void chapterId;
  void topicId;

  return {
    ok: true,
    draft: {
      subjectCode: subjectCode.toUpperCase(),
      chapter: get('chapter') || null,
      topic: get('topic') || null,
      image: get('image') || null,
      question,
    },
  };
}
