-- migrate:up

-- Learn, phase 5: AI-assisted grading.
-- Adds teacher answer sheets / rubrics (in a separate table so published homework
-- questions remain immutable), optional class shelf reference links, private
-- teacher-only grading reference files, extracted text on file answers, and
-- teacher-reviewed AI draft grades on submissions and answers.

ALTER TABLE learn_homeworks
  ADD COLUMN show_model_answers_after_grading boolean NOT NULL DEFAULT false,
  ADD COLUMN grading_notes text NOT NULL DEFAULT '',
  ADD CONSTRAINT learn_homeworks_grading_notes_length CHECK (char_length(grading_notes) <= 5000);

CREATE TABLE learn_homework_rubrics (
  question_id uuid PRIMARY KEY REFERENCES learn_homework_questions(id) ON DELETE CASCADE,
  model_answer text NOT NULL DEFAULT '',
  grading_criteria text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_homework_rubrics_model_answer_length CHECK (char_length(model_answer) <= 10000),
  CONSTRAINT learn_homework_rubrics_criteria_length CHECK (char_length(grading_criteria) <= 5000)
);

CREATE TRIGGER learn_homework_rubrics_set_updated_at
  BEFORE UPDATE ON learn_homework_rubrics
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE learn_homework_context_documents (
  homework_id uuid NOT NULL REFERENCES learn_homeworks(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES learn_documents(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (homework_id, document_id)
);
CREATE INDEX learn_homework_context_documents_doc_idx
  ON learn_homework_context_documents (document_id);

CREATE TABLE learn_homework_reference_files (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  homework_id uuid NOT NULL REFERENCES learn_homeworks(id) ON DELETE CASCADE,
  file_public_id text NOT NULL,
  file_name text NOT NULL,
  file_size_bytes bigint NOT NULL,
  file_mime_type text NOT NULL,
  extracted_text text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_homework_ref_files_name_length CHECK (char_length(file_name) BETWEEN 1 AND 255),
  CONSTRAINT learn_homework_ref_files_size_valid CHECK (file_size_bytes >= 0)
);
CREATE INDEX learn_homework_reference_files_hw_idx
  ON learn_homework_reference_files (homework_id, created_at ASC, id ASC);

CREATE FUNCTION learn_homework_reference_files_trash() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.file_public_id IS NOT NULL THEN
    INSERT INTO learn_file_trash (public_id)
    VALUES (OLD.file_public_id)
    ON CONFLICT (public_id) DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER learn_homework_reference_files_trash_trigger
  AFTER DELETE ON learn_homework_reference_files
  FOR EACH ROW EXECUTE FUNCTION learn_homework_reference_files_trash();

ALTER TABLE learn_homework_submissions
  ADD COLUMN ai_draft_total_score integer,
  ADD COLUMN ai_draft_overall_feedback text NOT NULL DEFAULT '',
  ADD COLUMN ai_draft_provider text,
  ADD COLUMN ai_draft_model text,
  ADD COLUMN ai_draft_graded_at timestamptz,
  ADD COLUMN ai_draft_needs_review boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT learn_homework_submissions_ai_score_valid CHECK (
    ai_draft_total_score IS NULL OR ai_draft_total_score >= 0
  ),
  ADD CONSTRAINT learn_homework_submissions_ai_feedback_length CHECK (
    char_length(ai_draft_overall_feedback) <= 4000
  ),
  ADD CONSTRAINT learn_homework_submissions_ai_provider_valid CHECK (
    ai_draft_provider IS NULL OR ai_draft_provider IN ('gemini', 'claude')
  );

ALTER TABLE learn_homework_answers
  ADD COLUMN extracted_text text,
  ADD COLUMN ai_draft_points integer,
  ADD COLUMN ai_draft_feedback text NOT NULL DEFAULT '',
  ADD COLUMN ai_draft_needs_review boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT learn_homework_answers_ai_points_valid CHECK (
    ai_draft_points IS NULL OR ai_draft_points >= 0
  ),
  ADD CONSTRAINT learn_homework_answers_ai_feedback_length CHECK (
    char_length(ai_draft_feedback) <= 2000
  );

-- migrate:down

ALTER TABLE learn_homework_answers
  DROP CONSTRAINT IF EXISTS learn_homework_answers_ai_feedback_length,
  DROP CONSTRAINT IF EXISTS learn_homework_answers_ai_points_valid,
  DROP COLUMN IF EXISTS ai_draft_needs_review,
  DROP COLUMN IF EXISTS ai_draft_feedback,
  DROP COLUMN IF EXISTS ai_draft_points,
  DROP COLUMN IF EXISTS extracted_text;

ALTER TABLE learn_homework_submissions
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_ai_provider_valid,
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_ai_feedback_length,
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_ai_score_valid,
  DROP COLUMN IF EXISTS ai_draft_needs_review,
  DROP COLUMN IF EXISTS ai_draft_graded_at,
  DROP COLUMN IF EXISTS ai_draft_model,
  DROP COLUMN IF EXISTS ai_draft_provider,
  DROP COLUMN IF EXISTS ai_draft_overall_feedback,
  DROP COLUMN IF EXISTS ai_draft_total_score;

DROP TRIGGER IF EXISTS learn_homework_reference_files_trash_trigger ON learn_homework_reference_files;
DROP FUNCTION IF EXISTS learn_homework_reference_files_trash();
DROP TABLE IF EXISTS learn_homework_reference_files;
DROP TABLE IF EXISTS learn_homework_context_documents;
DROP TRIGGER IF EXISTS learn_homework_rubrics_set_updated_at ON learn_homework_rubrics;
DROP TABLE IF EXISTS learn_homework_rubrics;

ALTER TABLE learn_homeworks
  DROP CONSTRAINT IF EXISTS learn_homeworks_grading_notes_length,
  DROP COLUMN IF EXISTS grading_notes,
  DROP COLUMN IF EXISTS show_model_answers_after_grading;
