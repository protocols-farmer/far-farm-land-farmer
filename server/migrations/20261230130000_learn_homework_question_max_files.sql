-- migrate:up

-- Per-question file upload limit (1 = single-file default, 2..5 = multiple files enabled).
-- Existing questions default to 1 so the multiple-files toggle starts off.
ALTER TABLE learn_homework_questions
  ADD COLUMN max_files integer NOT NULL DEFAULT 1;

ALTER TABLE learn_homework_questions
  ADD CONSTRAINT learn_homework_questions_max_files_valid
    CHECK (max_files BETWEEN 1 AND 5 AND (kind = 'file' OR max_files = 1));

-- migrate:down

ALTER TABLE learn_homework_questions
  DROP CONSTRAINT IF EXISTS learn_homework_questions_max_files_valid,
  DROP COLUMN IF EXISTS max_files;
