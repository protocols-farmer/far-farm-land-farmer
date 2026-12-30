-- migrate:up

-- Widen aggregate score columns from numeric(7,2) (max 99,999.99) to numeric(8,2)
-- (max 999,999.99) so a homework with the maximum 100 questions x 1,000 points
-- (= 100,000.00) never hits PostgreSQL numeric overflow (22003).

ALTER TABLE learn_homework_submissions
  ALTER COLUMN total_score TYPE numeric(8,2) USING total_score::numeric(8,2),
  ALTER COLUMN max_score TYPE numeric(8,2) USING max_score::numeric(8,2),
  ALTER COLUMN ai_draft_total_score TYPE numeric(8,2) USING ai_draft_total_score::numeric(8,2);

ALTER TABLE learn_homework_appeals
  ALTER COLUMN previous_score TYPE numeric(8,2) USING previous_score::numeric(8,2),
  ALTER COLUMN new_score TYPE numeric(8,2) USING new_score::numeric(8,2);

-- migrate:down

ALTER TABLE learn_homework_appeals
  ALTER COLUMN previous_score TYPE numeric(7,2) USING least(previous_score, 99999.99)::numeric(7,2),
  ALTER COLUMN new_score TYPE numeric(7,2) USING least(new_score, 99999.99)::numeric(7,2);

ALTER TABLE learn_homework_submissions
  ALTER COLUMN total_score TYPE numeric(7,2) USING least(total_score, 99999.99)::numeric(7,2),
  ALTER COLUMN max_score TYPE numeric(7,2) USING least(max_score, 99999.99)::numeric(7,2),
  ALTER COLUMN ai_draft_total_score TYPE numeric(7,2) USING least(ai_draft_total_score, 99999.99)::numeric(7,2);
