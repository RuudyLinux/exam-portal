import type { ExamAnalytics } from '../analytics/analytics.service';
import type { Report } from './report';

interface QuestionRow {
  questionId: string;
  subject: string | null;
  difficulty: string | null;
  body: string;
  shown: number;
  correct: number;
  partial: number;
  wrong: number;
  unanswered: number;
  accuracy: number | null;
  avgTimeSec: number | null;
  discrimination: number | null;
  keyCorrected: boolean;
  options: { body: string; isKey: boolean; chosen: number; share: number | null }[];
}

interface ResultRow {
  rank: number | null;
  percentile: unknown;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  marksObtained: unknown;
  maxMarks: unknown;
  percentage: unknown;
  passed: boolean;
  timeTakenSec: number | null;
  student: {
    studentCode: string;
    rollNo: string | null;
    batch: { name: string } | null;
    user: { fullName: string };
  };
  session: { attemptNo: number };
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const stamp = (): string => new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const oneLine = (s: string, max: number): string => s.replace(/\s+/g, ' ').slice(0, max);

export function resultsReport(examName: string, rows: ResultRow[]): Report {
  return {
    title: `Results - ${examName}`,
    subtitle: `${rows.length} attempts - generated ${stamp()}`,
    sections: [
      {
        heading: 'Results',
        columns: [
          { label: 'Rank', weight: 0.6, align: 'right' },
          { label: 'Pctile', weight: 0.7, align: 'right' },
          { label: 'Student ID', weight: 1.2 },
          { label: 'Name', weight: 2.4 },
          { label: 'Roll no', weight: 1 },
          { label: 'Batch', weight: 1.4 },
          { label: 'Attempt', weight: 0.7, align: 'right' },
          { label: 'Correct', weight: 0.7, align: 'right' },
          { label: 'Wrong', weight: 0.7, align: 'right' },
          { label: 'Blank', weight: 0.7, align: 'right' },
          { label: 'Marks', weight: 0.8, align: 'right' },
          { label: 'Max', weight: 0.7, align: 'right' },
          { label: '%', weight: 0.7, align: 'right' },
          { label: 'Result', weight: 0.8 },
          { label: 'Time (s)', weight: 0.8, align: 'right' },
        ],
        rows: rows.map((r) => [
          r.rank,
          num(r.percentile),
          r.student.studentCode,
          r.student.user.fullName,
          r.student.rollNo,
          r.student.batch?.name ?? null,
          r.session.attemptNo,
          r.correctCount,
          r.incorrectCount,
          r.unansweredCount,
          num(r.marksObtained),
          num(r.maxMarks),
          num(r.percentage),
          r.passed ? 'PASS' : 'FAIL',
          r.timeTakenSec,
        ]),
      },
    ],
  };
}

export function analyticsReport(a: ExamAnalytics): Report {
  const p = a.participation;
  const s = a.scores;
  const band = (i: number): string => (i === 9 ? '90-100%' : `${i * 10}% to under ${i * 10 + 10}%`);
  return {
    title: `Analytics - ${a.exam.name}`,
    subtitle: `Total ${a.exam.totalMarks} marks - pass ${a.exam.passMarks} - generated ${stamp()}`,
    sections: [
      {
        heading: 'Summary',
        columns: [
          { label: 'Measure', weight: 3 },
          { label: 'Value', weight: 1, align: 'right' },
        ],
        rows: [
          ['Eligible students', p.eligible],
          ['Started', p.started],
          ['Completed', p.completed],
          ['Terminated', p.terminated],
          ['Not started', p.notStarted],
          ['Participation %', p.participationPct],
          ['Mean marks', s.mean],
          ['Median marks', s.median],
          ['Standard deviation', s.stddev],
          ['Lowest marks', s.min],
          ['Highest marks', s.max],
          ['Passed', s.passed],
          ['Pass %', s.passPct],
          ['Average percentage', s.avgPercentage],
          ['Average time (s)', a.time.avgSec],
          ['Median time (s)', a.time.medianSec],
        ],
      },
      {
        heading: 'Score distribution',
        columns: [
          { label: 'Score band', weight: 2 },
          { label: 'Students', weight: 1, align: 'right' },
        ],
        rows: s.bands.map((n, i) => [band(i), n]),
      },
      {
        heading: 'Subjects',
        columns: [
          { label: 'Code', weight: 1 },
          { label: 'Subject', weight: 3 },
          { label: 'Avg marks', weight: 1, align: 'right' },
          { label: 'Max marks', weight: 1, align: 'right' },
          { label: 'Avg %', weight: 1, align: 'right' },
        ],
        rows: a.subjects.map((x) => [x.code, x.name, x.avgMarks, x.maxMarks, x.avgPercentage]),
      },
      {
        heading: 'Batches',
        columns: [
          { label: 'Batch', weight: 3 },
          { label: 'Students', weight: 1, align: 'right' },
          { label: 'Mean', weight: 1, align: 'right' },
          { label: 'Avg %', weight: 1, align: 'right' },
          { label: 'Passed', weight: 1, align: 'right' },
        ],
        rows: a.batches.map((x) => [x.name, x.n, x.mean, x.avgPercentage, x.passed]),
      },
      {
        heading: 'Difficulty',
        columns: [
          { label: 'Difficulty', weight: 2 },
          { label: 'Shown', weight: 1, align: 'right' },
          { label: 'Correct', weight: 1, align: 'right' },
          { label: 'Partial', weight: 1, align: 'right' },
          { label: 'Wrong', weight: 1, align: 'right' },
          { label: 'Unanswered', weight: 1, align: 'right' },
          { label: 'Accuracy %', weight: 1, align: 'right' },
        ],
        rows: a.difficulty.map((d) => [
          d.difficulty,
          d.shown,
          d.correct,
          d.partial,
          d.wrong,
          d.unanswered,
          d.accuracy,
        ]),
      },
    ],
  };
}

export function questionsReport(examName: string, qs: QuestionRow[]): Report {
  return {
    title: `Question analysis - ${examName}`,
    subtitle: `${qs.length} questions - accuracy is judged against the current key - generated ${stamp()}`,
    sections: [
      {
        heading: 'Questions',
        columns: [
          { label: '#', weight: 0.4, align: 'right' },
          { label: 'Subject', weight: 0.9 },
          { label: 'Level', weight: 0.8 },
          { label: 'Question', weight: 4 },
          { label: 'Shown', weight: 0.6, align: 'right' },
          { label: 'Correct', weight: 0.7, align: 'right' },
          { label: 'Partial', weight: 0.7, align: 'right' },
          { label: 'Wrong', weight: 0.6, align: 'right' },
          { label: 'Blank', weight: 0.6, align: 'right' },
          { label: 'Acc %', weight: 0.7, align: 'right' },
          { label: 'Avg s', weight: 0.6, align: 'right' },
          { label: 'Discr.', weight: 0.7, align: 'right' },
          { label: 'Key fixed', weight: 0.8 },
        ],
        rows: qs.map((q, i) => [
          i + 1,
          q.subject,
          q.difficulty,
          oneLine(q.body, 300),
          q.shown,
          q.correct,
          q.partial,
          q.wrong,
          q.unanswered,
          q.accuracy,
          q.avgTimeSec,
          q.discrimination,
          q.keyCorrected,
        ]),
      },
      {
        heading: 'Options',
        columns: [
          { label: 'Q #', weight: 0.5, align: 'right' },
          { label: 'Option', weight: 5 },
          { label: 'Key', weight: 0.6 },
          { label: 'Chosen', weight: 0.8, align: 'right' },
          { label: 'Share %', weight: 0.8, align: 'right' },
        ],
        rows: qs.flatMap((q, i) =>
          q.options.map((o) => [i + 1, oneLine(o.body, 200), o.isKey, o.chosen, o.share]),
        ),
      },
    ],
  };
}
