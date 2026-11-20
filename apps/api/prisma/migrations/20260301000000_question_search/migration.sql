-- Full-text search over question text and explanation (docs/02, idx_questions_search).
-- A stored generated column stays in sync with no trigger and no application code.
-- 'simple' keeps stems and symbols searchable: an English config would drop
-- stop words that matter in exam text ("not", "no", "only").
ALTER TABLE "questions"
  ADD COLUMN "search_tsv" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce("body", '') || ' ' || coalesce("explanation", ''))
  ) STORED;

CREATE INDEX "idx_questions_search" ON "questions" USING GIN ("search_tsv");
