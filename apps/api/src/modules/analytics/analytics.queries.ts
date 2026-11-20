import { Prisma } from '@prisma/client';

/**
 * Every analytic is one SQL query over the stored records, so any number on any
 * screen can be reproduced by running the same query by hand (docs/analytics.md
 * lists them). Nothing is computed from a cached or derived copy: they read
 * `exam_results`, `exam_sessions`, `student_responses` and the frozen paper
 * snapshots directly.
 *
 * DEFINITIONS
 *
 *  scope        the students on the exam's roster that the viewer may see. An
 *               Admin, or the exam's creator, sees everyone; other staff see only
 *               the batches they supervise. Every figure below is within scope.
 *
 *  counted      one result per student: their best attempt (highest marks, then
 *               earliest), ignoring attempts ended by termination. A retake never
 *               counts twice, and an exam ended for misconduct counts for nothing.
 *               This is the same rule the ranking uses.
 *
 *  participation   eligible = students in scope; started = those with any session;
 *               completed = counted results; terminated = those with a terminated
 *               session; notStarted = eligible - started.
 *
 *  scores       mean, median (continuous, so the average of the middle two for an
 *               even count), population standard deviation, min and max of the
 *               counted marks; passed = counted results with passed = true.
 *
 *  question outcome, for a question as it appeared on a counted student's paper,
 *               judged against the exam's CURRENT key (a recorded correction
 *               overrides the paper's frozen key, as re-evaluation does):
 *                 UNANSWERED  nothing selected
 *                 CORRECT     the selected set equals the key set
 *                 PARTIAL     a non-empty proper subset of the key, no wrong option
 *                 WRONG       anything else
 *               accuracy = CORRECT / (students who were shown the question).
 *
 *  discrimination  accuracy among the top 27% of counted students by marks minus
 *               accuracy among the bottom 27%; null below 10 counted students,
 *               where it means nothing.
 */

/** The shared first half: the visible students and their counted results. */
export function scopeAndBest(examId: bigint, batchIds: number[] | null): Prisma.Sql {
  return Prisma.sql`
    scope AS (
      SELECT es.student_id
      FROM exam_eligible_students es
      JOIN students st ON st.id = es.student_id
      WHERE es.exam_id = ${examId}
        AND (${batchIds}::int[] IS NULL OR st.batch_id = ANY(${batchIds}::int[]))
    ),
    best AS (
      SELECT DISTINCT ON (r.student_id)
        r.id AS result_id, r.student_id, r.session_id, r.marks_obtained, r.max_marks,
        r.percentage, r.passed, r.time_taken_sec, sess.attempt_no, sess.paper_id
      FROM exam_results r
      JOIN exam_sessions sess ON sess.id = r.session_id
      WHERE r.exam_id = ${examId}
        AND sess.status <> 'TERMINATED'
        AND r.student_id IN (SELECT student_id FROM scope)
      ORDER BY r.student_id, r.marks_obtained DESC, sess.attempt_no ASC
    )`;
}

export interface OverviewRow {
  eligible: number;
  started: number;
  terminated: number;
  completed: number;
  mean: number | null;
  median: number | null;
  stddev: number | null;
  min: number | null;
  max: number | null;
  passed: number;
  avg_percentage: number | null;
  avg_time_sec: number | null;
  median_time_sec: number | null;
  duration_sec: number;
}

export const overviewSql = (examId: bigint, batchIds: number[] | null) => Prisma.sql`
  WITH ${scopeAndBest(examId, batchIds)}
  SELECT
    (SELECT count(*) FROM scope)::int AS eligible,
    (SELECT count(DISTINCT s.student_id) FROM exam_sessions s
       WHERE s.exam_id = ${examId} AND s.student_id IN (SELECT student_id FROM scope))::int AS started,
    (SELECT count(DISTINCT s.student_id) FROM exam_sessions s
       WHERE s.exam_id = ${examId} AND s.status = 'TERMINATED'
         AND s.student_id IN (SELECT student_id FROM scope))::int AS terminated,
    (SELECT count(*) FROM best)::int AS completed,
    (SELECT avg(marks_obtained) FROM best)::float8 AS mean,
    (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY marks_obtained) FROM best)::float8 AS median,
    (SELECT stddev_pop(marks_obtained) FROM best)::float8 AS stddev,
    (SELECT min(marks_obtained) FROM best)::float8 AS min,
    (SELECT max(marks_obtained) FROM best)::float8 AS max,
    (SELECT count(*) FROM best WHERE passed)::int AS passed,
    (SELECT avg(percentage) FROM best)::float8 AS avg_percentage,
    (SELECT avg(time_taken_sec) FROM best)::float8 AS avg_time_sec,
    (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY time_taken_sec) FROM best)::float8 AS median_time_sec,
    (SELECT duration_minutes * 60 FROM exams WHERE id = ${examId})::int AS duration_sec`;

/** Ten bands of 10% of full marks; below zero lands in the first, full marks in the last. */
export const scoreBandsSql = (examId: bigint, batchIds: number[] | null) => Prisma.sql`
  WITH ${scopeAndBest(examId, batchIds)}
  SELECT LEAST(9, GREATEST(0, floor(percentage / 10)))::int AS band, count(*)::int AS n
  FROM best GROUP BY 1 ORDER BY 1`;

/** Ten bands of 10% of the exam's duration actually used. */
export const timeBandsSql = (examId: bigint, batchIds: number[] | null) => Prisma.sql`
  WITH ${scopeAndBest(examId, batchIds)}
  SELECT LEAST(9, GREATEST(0, floor(time_taken_sec::float8 / (
           (SELECT duration_minutes * 60 FROM exams WHERE id = ${examId}) ) * 10)))::int AS band,
         count(*)::int AS n
  FROM best WHERE time_taken_sec IS NOT NULL GROUP BY 1 ORDER BY 1`;

export const subjectsSql = (examId: bigint, batchIds: number[] | null) => Prisma.sql`
  WITH ${scopeAndBest(examId, batchIds)}
  SELECT sub.id AS subject_id, sub.code, sub.name,
         avg(b.marks_obtained)::float8 AS avg_marks,
         avg(b.max_marks)::float8 AS max_marks,
         (sum(b.marks_obtained) / NULLIF(sum(b.max_marks), 0) * 100)::float8 AS avg_percentage,
         count(*)::int AS n
  FROM best
  JOIN result_subject_breakdown b ON b.result_id = best.result_id
  JOIN subjects sub ON sub.id = b.subject_id
  GROUP BY sub.id, sub.code, sub.name
  ORDER BY sub.code`;

export const batchesSql = (examId: bigint, batchIds: number[] | null) => Prisma.sql`
  WITH ${scopeAndBest(examId, batchIds)}
  SELECT bt.id AS batch_id, bt.name,
         count(*)::int AS n,
         avg(best.marks_obtained)::float8 AS mean,
         avg(best.percentage)::float8 AS avg_percentage,
         (count(*) FILTER (WHERE best.passed))::int AS passed
  FROM best
  JOIN students st ON st.id = best.student_id
  JOIN batches bt ON bt.id = st.batch_id
  GROUP BY bt.id, bt.name
  ORDER BY bt.name`;

/** Each counted student's response to each question on their paper, with the effective key. */
const questionBase = (examId: bigint, batchIds: number[] | null) => Prisma.sql`
  ${scopeAndBest(examId, batchIds)},
  q AS (
    SELECT
      pq.question_id,
      best.student_id,
      best.marks_obtained,
      pq.snapshot->>'difficulty' AS difficulty,
      (pq.snapshot->'subject'->>'code') AS subject_code,
      COALESCE(sr.selected_option_ids, ARRAY[]::bigint[]) AS sel,
      COALESCE(
        ko.correct_option_ids,
        ARRAY(SELECT jsonb_array_elements_text(pq.snapshot->'correctOptionIds')::bigint)
      ) AS key,
      sr.time_spent_ms
    FROM best
    JOIN exam_paper_questions pq ON pq.paper_id = best.paper_id
    LEFT JOIN student_responses sr
      ON sr.session_id = best.session_id AND sr.paper_question_id = pq.id
    LEFT JOIN exam_key_overrides ko
      ON ko.exam_id = ${examId} AND ko.question_id = pq.question_id
  ),
  graded AS (
    SELECT q.*,
      CASE
        WHEN cardinality(sel) = 0 THEN 'UNANSWERED'
        WHEN sel <@ key AND key <@ sel THEN 'CORRECT'
        WHEN sel <@ key THEN 'PARTIAL'
        ELSE 'WRONG'
      END AS outcome
    FROM q
  )`;

export interface QuestionRow {
  question_id: bigint;
  subject_code: string | null;
  difficulty: string | null;
  shown: number;
  correct: number;
  partial: number;
  wrong: number;
  unanswered: number;
  avg_time_sec: number | null;
  discrimination: number | null;
}

export const questionsSql = (examId: bigint, batchIds: number[] | null) => Prisma.sql`
  WITH ${questionBase(examId, batchIds)},
  cut AS (
    SELECT percentile_cont(0.73) WITHIN GROUP (ORDER BY marks_obtained) AS hi,
           percentile_cont(0.27) WITHIN GROUP (ORDER BY marks_obtained) AS lo,
           count(*) AS n
    FROM best
  )
  SELECT
    question_id,
    max(subject_code) AS subject_code,
    max(difficulty) AS difficulty,
    count(*)::int AS shown,
    (count(*) FILTER (WHERE outcome = 'CORRECT'))::int AS correct,
    (count(*) FILTER (WHERE outcome = 'PARTIAL'))::int AS partial,
    (count(*) FILTER (WHERE outcome = 'WRONG'))::int AS wrong,
    (count(*) FILTER (WHERE outcome = 'UNANSWERED'))::int AS unanswered,
    (avg(time_spent_ms) FILTER (WHERE outcome <> 'UNANSWERED') / 1000.0)::float8 AS avg_time_sec,
    CASE WHEN (SELECT n FROM cut) < 10 THEN NULL ELSE
      ( avg((outcome = 'CORRECT')::int) FILTER (WHERE marks_obtained >= (SELECT hi FROM cut))
      - avg((outcome = 'CORRECT')::int) FILTER (WHERE marks_obtained <= (SELECT lo FROM cut)) )::float8
    END AS discrimination
  FROM graded
  GROUP BY question_id
  ORDER BY question_id`;

export const difficultySql = (examId: bigint, batchIds: number[] | null) => Prisma.sql`
  WITH ${questionBase(examId, batchIds)}
  SELECT difficulty,
         count(*)::int AS shown,
         (count(*) FILTER (WHERE outcome = 'CORRECT'))::int AS correct,
         (count(*) FILTER (WHERE outcome = 'PARTIAL'))::int AS partial,
         (count(*) FILTER (WHERE outcome = 'WRONG'))::int AS wrong,
         (count(*) FILTER (WHERE outcome = 'UNANSWERED'))::int AS unanswered
  FROM graded
  GROUP BY difficulty
  ORDER BY CASE difficulty WHEN 'EASY' THEN 1 WHEN 'MEDIUM' THEN 2 ELSE 3 END`;

/** How many counted students chose each option of each question, for distractor analysis. */
export const optionsSql = (examId: bigint, batchIds: number[] | null) => Prisma.sql`
  WITH ${questionBase(examId, batchIds)}
  SELECT question_id, opt AS option_id, count(*)::int AS chosen,
         (bool_or(opt = ANY(key)))::boolean AS is_key
  FROM graded, unnest(sel) AS opt
  GROUP BY question_id, opt
  ORDER BY question_id, opt`;

export interface LeaderboardRow {
  rank: number;
  student_id: bigint;
  student_code: string;
  name: string;
  batch: string | null;
  marks: number;
  max_marks: number;
  percentage: number;
}

/** Competition ranking (ties share a place) over the counted results. */
export const leaderboardSql = (
  examId: bigint,
  batchIds: number[] | null,
  limit: number,
) => Prisma.sql`
  WITH ${scopeAndBest(examId, batchIds)}
  SELECT RANK() OVER (ORDER BY best.marks_obtained DESC)::int AS rank,
         best.student_id, st.student_code, u.full_name AS name, bt.name AS batch,
         best.marks_obtained::float8 AS marks, best.max_marks::float8 AS max_marks,
         best.percentage::float8 AS percentage
  FROM best
  JOIN students st ON st.id = best.student_id
  JOIN users u ON u.id = st.user_id
  LEFT JOIN batches bt ON bt.id = st.batch_id
  ORDER BY rank, st.student_code
  LIMIT ${limit}`;
