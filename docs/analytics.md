# Analytics and exports

Every number on an analytics screen is one SQL query over the stored records. Nothing is cached or kept in a
second table, so an examiner who doubts a figure can run the query below in `psql` and get the same answer.
The queries live in `apps/api/src/modules/analytics/analytics.queries.ts`; this page is the explanation.

The integration test `apps/api/test/analytics.integration.test.ts` checks the figures three ways: against hand
arithmetic for a seven-student exam, against a recomputation in the test that does not use these queries, and
against the staff-scoped view of the same exam.

## Definitions

These words mean exactly one thing everywhere in the product.

| Term                     | Meaning                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **scope**                | The students on the exam's roster that the viewer may see. An Admin, or the staff member who created the exam, sees everyone. Other staff see only students in batches they supervise. Every figure, including question statistics and the leaderboard, is computed inside scope.                                                                                     |
| **counted result**       | One result per student: their best attempt (highest marks, then the earliest attempt). Attempts ended by termination never count. A retake cannot count twice, and an exam ended for misconduct counts for nothing. This is the same rule the ranking uses.                                                                                                           |
| **eligible**             | Students in scope.                                                                                                                                                                                                                                                                                                                                                    |
| **started**              | Eligible students with at least one session.                                                                                                                                                                                                                                                                                                                          |
| **completed**            | Counted results.                                                                                                                                                                                                                                                                                                                                                      |
| **terminated**           | Eligible students with a terminated session.                                                                                                                                                                                                                                                                                                                          |
| **mean, median, spread** | Mean, median and population standard deviation of counted marks. The median of an even count is the average of the middle two.                                                                                                                                                                                                                                        |
| **pass rate**            | Counted results with `passed = true`, divided by completed.                                                                                                                                                                                                                                                                                                           |
| **question outcome**     | For a question as it appeared on a counted student's paper, judged against the exam's _current_ key (a recorded key correction overrides the paper's frozen key, as re-evaluation does). `UNANSWERED`: nothing selected. `CORRECT`: the selected set equals the key set. `PARTIAL`: a non-empty proper subset of the key and no wrong option. `WRONG`: anything else. |
| **accuracy**             | `CORRECT` divided by the students who were shown the question.                                                                                                                                                                                                                                                                                                        |
| **discrimination**       | Accuracy among the top 27% of counted students by marks, minus accuracy among the bottom 27%. Shown only for 10 or more counted students. Near zero or negative means the question does not separate strong from weak.                                                                                                                                                |

Question text and option text come from the frozen paper snapshot, so editing a question later never changes
what an old exam's analysis shows.

## Reproducing a figure by hand

Set the exam id once, then paste the common table expressions in front of whichever query you need. For a
whole-exam (Admin) view, leave the batch filter out as shown. For a staff view, add
`AND st.batch_id IN (…the batch ids…)` to the `scope` query.

```sql
\set exam 42

-- The two building blocks every query uses.
WITH scope AS (
  SELECT es.student_id
  FROM exam_eligible_students es
  JOIN students st ON st.id = es.student_id
  WHERE es.exam_id = :exam
),
best AS (
  SELECT DISTINCT ON (r.student_id)
    r.id AS result_id, r.student_id, r.session_id, r.marks_obtained, r.max_marks,
    r.percentage, r.passed, r.time_taken_sec, sess.attempt_no, sess.paper_id
  FROM exam_results r
  JOIN exam_sessions sess ON sess.id = r.session_id
  WHERE r.exam_id = :exam
    AND sess.status <> 'TERMINATED'
    AND r.student_id IN (SELECT student_id FROM scope)
  ORDER BY r.student_id, r.marks_obtained DESC, sess.attempt_no ASC
)
```

### Participation and scores

```sql
SELECT
  (SELECT count(*) FROM scope)                                              AS eligible,
  (SELECT count(DISTINCT s.student_id) FROM exam_sessions s
     WHERE s.exam_id = :exam AND s.student_id IN (SELECT student_id FROM scope)) AS started,
  (SELECT count(*) FROM best)                                               AS completed,
  (SELECT avg(marks_obtained) FROM best)                                    AS mean,
  (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY marks_obtained) FROM best) AS median,
  (SELECT stddev_pop(marks_obtained) FROM best)                             AS stddev,
  (SELECT min(marks_obtained) FROM best)                                    AS min,
  (SELECT max(marks_obtained) FROM best)                                    AS max,
  (SELECT count(*) FROM best WHERE passed)                                  AS passed,
  (SELECT avg(percentage) FROM best)                                        AS avg_percentage;
```

The screen rounds to two decimals. `terminated` is the same count as `started`, restricted to
`s.status = 'TERMINATED'`.

### Score distribution

Ten bands of 10% of full marks. Negative scores land in the first band, full marks in the last.

```sql
SELECT LEAST(9, GREATEST(0, floor(percentage / 10)))::int AS band, count(*)
FROM best GROUP BY 1 ORDER BY 1;
```

### Time used

Ten bands of 10% of the exam's duration:

```sql
SELECT LEAST(9, GREATEST(0, floor(time_taken_sec::float8 /
         (SELECT duration_minutes * 60 FROM exams WHERE id = :exam) * 10)))::int AS band,
       count(*)
FROM best WHERE time_taken_sec IS NOT NULL GROUP BY 1 ORDER BY 1;
```

### By subject and by batch

```sql
-- subject
SELECT sub.code, sub.name,
       avg(b.marks_obtained) AS avg_marks, avg(b.max_marks) AS max_marks,
       sum(b.marks_obtained) / NULLIF(sum(b.max_marks), 0) * 100 AS avg_percentage
FROM best
JOIN result_subject_breakdown b ON b.result_id = best.result_id
JOIN subjects sub ON sub.id = b.subject_id
GROUP BY sub.id, sub.code, sub.name ORDER BY sub.code;

-- batch
SELECT bt.name, count(*) AS n, avg(best.marks_obtained) AS mean,
       avg(best.percentage) AS avg_percentage, count(*) FILTER (WHERE best.passed) AS passed
FROM best
JOIN students st ON st.id = best.student_id
JOIN batches bt ON bt.id = st.batch_id
GROUP BY bt.id, bt.name ORDER BY bt.name;
```

A subject's average percentage is total marks over total available, so a subject with more questions
weighs more.

### Questions, difficulty and options

These need each counted student's answer to each question, graded against the effective key. Add this to the
`WITH` list after `best`:

```sql
, q AS (
  SELECT pq.question_id, best.student_id, best.marks_obtained,
         pq.snapshot->>'difficulty' AS difficulty,
         COALESCE(sr.selected_option_ids, ARRAY[]::bigint[]) AS sel,
         COALESCE(ko.correct_option_ids,
                  ARRAY(SELECT jsonb_array_elements_text(pq.snapshot->'correctOptionIds')::bigint)) AS key,
         sr.time_spent_ms
  FROM best
  JOIN exam_paper_questions pq ON pq.paper_id = best.paper_id
  LEFT JOIN student_responses sr
    ON sr.session_id = best.session_id AND sr.paper_question_id = pq.id
  LEFT JOIN exam_key_overrides ko
    ON ko.exam_id = :exam AND ko.question_id = pq.question_id
),
graded AS (
  SELECT q.*, CASE
    WHEN cardinality(sel) = 0 THEN 'UNANSWERED'
    WHEN sel <@ key AND key <@ sel THEN 'CORRECT'
    WHEN sel <@ key THEN 'PARTIAL'
    ELSE 'WRONG' END AS outcome
  FROM q
)
```

Then:

```sql
-- accuracy per question
SELECT question_id, count(*) AS shown,
       count(*) FILTER (WHERE outcome = 'CORRECT')    AS correct,
       count(*) FILTER (WHERE outcome = 'PARTIAL')    AS partial,
       count(*) FILTER (WHERE outcome = 'WRONG')      AS wrong,
       count(*) FILTER (WHERE outcome = 'UNANSWERED') AS unanswered
FROM graded GROUP BY question_id ORDER BY question_id;

-- by difficulty
SELECT difficulty, count(*) AS shown,
       count(*) FILTER (WHERE outcome = 'CORRECT') AS correct
FROM graded GROUP BY difficulty;

-- how many chose each option (distractor analysis)
SELECT question_id, opt AS option_id, count(*) AS chosen
FROM graded, unnest(sel) AS opt
GROUP BY question_id, opt ORDER BY question_id, opt;
```

Discrimination, for one question, is the accuracy of students whose marks are at or above the 73rd
percentile minus the accuracy of those at or below the 27th:

```sql
SELECT avg((outcome = 'CORRECT')::int) FILTER (WHERE marks_obtained >= (SELECT percentile_cont(0.73) WITHIN GROUP (ORDER BY marks_obtained) FROM best))
     - avg((outcome = 'CORRECT')::int) FILTER (WHERE marks_obtained <= (SELECT percentile_cont(0.27) WITHIN GROUP (ORDER BY marks_obtained) FROM best))
       AS discrimination
FROM graded WHERE question_id = 123;
```

### Leaderboard

Competition ranking: students on equal marks share a place and the next place is skipped.

```sql
SELECT RANK() OVER (ORDER BY best.marks_obtained DESC) AS rank,
       st.student_code, u.full_name, best.marks_obtained, best.percentage
FROM best
JOIN students st ON st.id = best.student_id
JOIN users u ON u.id = st.user_id
ORDER BY rank, st.student_code;
```

## What each audience sees

| Who     | Sees                                                                                                                                                                                                                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin   | Every figure, for every exam.                                                                                                                                                                                                                                                                                             |
| Staff   | The same screens, computed over their own students only. For an exam they created, everyone. They need `result.view`; exporting also needs `report.export`.                                                                                                                                                               |
| Student | Their own progress, from results released to them (best attempt per exam). The leaderboard only when the examiner turned **Show leaderboard** on for the exam, results are released, the exam has closed, and the student sat it without being terminated. Anything else is one refusal that says nothing about the exam. |

## Exports

PDF, Excel and CSV reports for an exam's **results**, its **analytics summary** and its **question
analysis** are built as background jobs.

1. `POST /exports` with `{ kind, format, examId }` answers at once with `202` and a job id.
2. `GET /exports/:id` reports `PENDING`, `RUNNING`, `DONE` or `FAILED`. The web app polls it and starts the
   download when the file is ready.
3. `GET /exports/:id/download` streams the file. Downloads are written to the audit log.

Properties worth knowing:

- **The API keeps answering.** Writers hand control back to the event loop every few dozen rows, Excel is
  written with a streaming writer, and at most two jobs run at once. The integration test exports a
  300-student exam to PDF, Excel and CSV together while it measures the latency of other requests.
- **Scope applies.** A staff member's export contains only their students, computed by the same code as the
  screens.
- **Private to the owner.** Only the person who asked for an export, or an Admin, can read or download it;
  everyone else gets "not found". A person can have three exports in progress at once.
- **Formulas cannot run.** Text starting with `=`, `+`, `-`, `@`, a tab or a carriage return is prefixed with
  an apostrophe in CSV and Excel, so a student named `=HYPERLINK(...)` is shown as text.
- **Files expire.** They are kept for `EXPORT_TTL_HOURS` (default 24) in `EXPORT_DIR` (default `./exports`),
  then deleted hourly together with their records. A restart marks any unfinished job `FAILED`.
- **Fonts.** The PDF uses a built-in Latin font, so characters outside Latin-1 (for example Devanagari or
  Gujarati names) print as `?`. Use the Excel or CSV export when names must keep their script.
- **CSV opens correctly in Excel.** It starts with a UTF-8 byte-order mark.
