-- migrate:up

-- Upgrade homework points and scores from integer to exact numeric(7,2) so
-- teachers and AI grading can award partial credit up to 2 decimal places
-- (e.g. 0.5, 0.25, 3.5, 0.6) without floating-point rounding drift.

ALTER TABLE learn_homework_questions
  DROP CONSTRAINT IF EXISTS learn_homework_questions_points_valid,
  ALTER COLUMN points TYPE numeric(7,2) USING points::numeric(7,2),
  ALTER COLUMN points SET DEFAULT 1,
  ADD CONSTRAINT learn_homework_questions_points_valid
    CHECK (points >= 0.01 AND points <= 1000);

ALTER TABLE learn_homework_answers
  DROP CONSTRAINT IF EXISTS learn_homework_answers_points_valid,
  DROP CONSTRAINT IF EXISTS learn_homework_answers_ai_points_valid,
  ALTER COLUMN points_awarded TYPE numeric(7,2) USING points_awarded::numeric(7,2),
  ALTER COLUMN ai_draft_points TYPE numeric(7,2) USING ai_draft_points::numeric(7,2),
  ADD CONSTRAINT learn_homework_answers_points_valid
    CHECK (points_awarded IS NULL OR points_awarded >= 0),
  ADD CONSTRAINT learn_homework_answers_ai_points_valid
    CHECK (ai_draft_points IS NULL OR ai_draft_points >= 0);

ALTER TABLE learn_homework_submissions
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_total_score_valid,
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_max_score_valid,
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_ai_score_valid,
  ALTER COLUMN total_score TYPE numeric(7,2) USING total_score::numeric(7,2),
  ALTER COLUMN max_score TYPE numeric(7,2) USING max_score::numeric(7,2),
  ALTER COLUMN max_score SET DEFAULT 0,
  ALTER COLUMN ai_draft_total_score TYPE numeric(7,2) USING ai_draft_total_score::numeric(7,2),
  ADD CONSTRAINT learn_homework_submissions_total_score_valid
    CHECK (total_score IS NULL OR total_score >= 0),
  ADD CONSTRAINT learn_homework_submissions_max_score_valid
    CHECK (max_score >= 0),
  ADD CONSTRAINT learn_homework_submissions_ai_score_valid
    CHECK (ai_draft_total_score IS NULL OR ai_draft_total_score >= 0);

ALTER TABLE learn_homework_appeals
  ALTER COLUMN previous_score TYPE numeric(7,2) USING previous_score::numeric(7,2),
  ALTER COLUMN new_score TYPE numeric(7,2) USING new_score::numeric(7,2),
  ADD CONSTRAINT learn_homework_appeals_scores_valid
    CHECK (
      (previous_score IS NULL OR previous_score >= 0)
      AND (new_score IS NULL OR new_score >= 0)
    );

-- migrate:down

ALTER TABLE learn_homework_appeals
  DROP CONSTRAINT IF EXISTS learn_homework_appeals_scores_valid,
  ALTER COLUMN previous_score TYPE integer USING round(previous_score)::integer,
  ALTER COLUMN new_score TYPE integer USING round(new_score)::integer;

ALTER TABLE learn_homework_submissions
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_total_score_valid,
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_max_score_valid,
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_ai_score_valid,
  ALTER COLUMN total_score TYPE integer USING round(total_score)::integer,
  ALTER COLUMN max_score TYPE integer USING round(max_score)::integer,
  ALTER COLUMN max_score SET DEFAULT 0,
  ALTER COLUMN ai_draft_total_score TYPE integer USING round(ai_draft_total_score)::integer,
  ADD CONSTRAINT learn_homework_submissions_total_score_valid
    CHECK (total_score IS NULL OR total_score >= 0),
  ADD CONSTRAINT learn_homework_submissions_max_score_valid
    CHECK (max_score >= 0),
  ADD CONSTRAINT learn_homework_submissions_ai_score_valid
    CHECK (ai_draft_total_score IS NULL OR ai_draft_total_score >= 0);

ALTER TABLE learn_homework_answers
  DROP CONSTRAINT IF EXISTS learn_homework_answers_points_valid,
  DROP CONSTRAINT IF EXISTS learn_homework_answers_ai_points_valid,
  ALTER COLUMN points_awarded TYPE integer USING round(points_awarded)::integer,
  ALTER COLUMN ai_draft_points TYPE integer USING round(ai_draft_points)::integer,
  ADD CONSTRAINT learn_homework_answers_points_valid
    CHECK (points_awarded IS NULL OR points_awarded >= 0),
  ADD CONSTRAINT learn_homework_answers_ai_points_valid
    CHECK (ai_draft_points IS NULL OR ai_draft_points >= 0);

ALTER TABLE learn_homework_questions
  DROP CONSTRAINT IF EXISTS learn_homework_questions_points_valid,
  ALTER COLUMN points TYPE integer USING greatest(1, round(points))::integer,
  ALTER COLUMN points SET DEFAULT 1,
  ADD CONSTRAINT learn_homework_questions_points_valid
    CHECK (points >= 1 AND points <= 1000);
