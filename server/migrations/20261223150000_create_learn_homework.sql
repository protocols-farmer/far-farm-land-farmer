-- migrate:up

-- Learn, phase 4: homework inside classes.
-- Owners build a homework as a draft (editable), then publish it (questions become
-- immutable). Supports four question types: mcq (single or multi-select), short, long,
-- and file upload. Server-side timer + optional due date + optional late cutoff
-- (closes_at) with automatic submission when time runs out.

CREATE TABLE learn_homeworks (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  class_id uuid NOT NULL REFERENCES learn_classes(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  instructions text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft',
  -- On-time deadline (optional). Submissions after due_at are tagged late.
  due_at timestamptz,
  -- Hard close cutoff (optional; must be >= due_at when both set). If NULL and due_at
  -- is set, due_at is the hard cutoff.
  closes_at timestamptz,
  -- Per-attempt timer in minutes once a participant clicks Start (optional).
  time_limit_minutes integer,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_homeworks_title_length CHECK (char_length(title) BETWEEN 1 AND 150),
  CONSTRAINT learn_homeworks_instructions_length CHECK (char_length(instructions) <= 5000),
  CONSTRAINT learn_homeworks_status_valid CHECK (status IN ('draft', 'published')),
  CONSTRAINT learn_homeworks_published_at_valid CHECK ((status = 'published') = (published_at IS NOT NULL)),
  CONSTRAINT learn_homeworks_closes_after_due CHECK (
    closes_at IS NULL OR due_at IS NULL OR closes_at >= due_at
  ),
  CONSTRAINT learn_homeworks_time_limit_valid CHECK (
    time_limit_minutes IS NULL OR time_limit_minutes BETWEEN 1 AND 10080
  )
);
CREATE INDEX learn_homeworks_class_idx ON learn_homeworks (class_id, created_at DESC, id DESC);

CREATE TRIGGER learn_homeworks_set_updated_at
  BEFORE UPDATE ON learn_homeworks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE learn_homework_questions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  homework_id uuid NOT NULL REFERENCES learn_homeworks(id) ON DELETE CASCADE,
  position integer NOT NULL,
  kind text NOT NULL,
  prompt text NOT NULL,
  points integer NOT NULL DEFAULT 1,
  -- MCQ fields (NULL / false for short, long, file).
  options text[],
  allow_multiple boolean NOT NULL DEFAULT false,
  correct_option_indices integer[],
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_homework_questions_position_valid CHECK (position >= 1),
  CONSTRAINT learn_homework_questions_kind_valid CHECK (kind IN ('mcq', 'short', 'long', 'file')),
  CONSTRAINT learn_homework_questions_prompt_length CHECK (char_length(prompt) BETWEEN 1 AND 4000),
  CONSTRAINT learn_homework_questions_points_valid CHECK (points BETWEEN 1 AND 1000),
  CONSTRAINT learn_homework_questions_mcq_valid CHECK (
    (kind = 'mcq'
      AND options IS NOT NULL
      AND cardinality(options) BETWEEN 2 AND 10
      AND correct_option_indices IS NOT NULL
      AND cardinality(correct_option_indices) >= 1
      AND (allow_multiple OR cardinality(correct_option_indices) = 1))
    OR (kind <> 'mcq'
      AND options IS NULL
      AND correct_option_indices IS NULL
      AND NOT allow_multiple)
  )
);
CREATE UNIQUE INDEX learn_homework_questions_order_idx ON learn_homework_questions (homework_id, position);

-- Once a homework is published, its questions are immutable at the database level too.
-- Deleting the parent homework still cascades cleanly (the parent row is already gone
-- when PostgreSQL fires the cascaded BEFORE DELETE trigger).
CREATE FUNCTION learn_homework_questions_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  hw_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT status INTO hw_status FROM learn_homeworks WHERE id = OLD.homework_id;
    IF NOT FOUND OR hw_status = 'draft' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Cannot modify questions of a published homework' USING ERRCODE = '23514';
  END IF;

  SELECT status INTO hw_status FROM learn_homeworks WHERE id = NEW.homework_id;
  IF hw_status = 'published' THEN
    RAISE EXCEPTION 'Cannot modify questions of a published homework' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER learn_homework_questions_immutable_trigger
  BEFORE INSERT OR UPDATE OR DELETE ON learn_homework_questions
  FOR EACH ROW EXECUTE FUNCTION learn_homework_questions_immutable();

CREATE TABLE learn_homework_submissions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  homework_id uuid NOT NULL REFERENCES learn_homeworks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  started_at timestamptz NOT NULL DEFAULT now(),
  -- Server-enforced hard deadline for this attempt: min(started_at + timer, closes_at ?? due_at).
  expires_at timestamptz,
  submitted_at timestamptz,
  auto_submitted boolean NOT NULL DEFAULT false,
  is_late boolean NOT NULL DEFAULT false,
  late_seconds integer NOT NULL DEFAULT 0,
  total_score integer,
  max_score integer NOT NULL DEFAULT 0,
  overall_feedback text NOT NULL DEFAULT '',
  graded_at timestamptz,
  graded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  appeal_message text,
  appealed_at timestamptz,
  resolution_note text,
  resolved_at timestamptz,
  resolved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_homework_submissions_unique UNIQUE (homework_id, student_id),
  CONSTRAINT learn_homework_submissions_status_valid CHECK (
    status IN ('pending', 'submitted', 'corrected', 'appealed', 'resolved')
  ),
  CONSTRAINT learn_homework_submissions_submitted_valid CHECK (
    (status = 'pending') = (submitted_at IS NULL)
  ),
  CONSTRAINT learn_homework_submissions_late_seconds_valid CHECK (late_seconds >= 0),
  CONSTRAINT learn_homework_submissions_total_score_valid CHECK (total_score IS NULL OR total_score >= 0),
  CONSTRAINT learn_homework_submissions_max_score_valid CHECK (max_score >= 0),
  CONSTRAINT learn_homework_submissions_feedback_length CHECK (char_length(overall_feedback) <= 4000),
  CONSTRAINT learn_homework_submissions_appeal_length CHECK (
    appeal_message IS NULL OR char_length(appeal_message) BETWEEN 1 AND 2000
  ),
  CONSTRAINT learn_homework_submissions_resolution_length CHECK (
    resolution_note IS NULL OR char_length(resolution_note) <= 2000
  )
);
CREATE INDEX learn_homework_submissions_hw_idx
  ON learn_homework_submissions (homework_id, status, updated_at DESC);
CREATE INDEX learn_homework_submissions_expiring_idx
  ON learn_homework_submissions (expires_at) WHERE status = 'pending' AND expires_at IS NOT NULL;

CREATE TRIGGER learn_homework_submissions_set_updated_at
  BEFORE UPDATE ON learn_homework_submissions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE learn_homework_answers (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  submission_id uuid NOT NULL REFERENCES learn_homework_submissions(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES learn_homework_questions(id) ON DELETE CASCADE,
  selected_option_indices integer[],
  answer_text text,
  file_public_id text,
  file_name text,
  file_size_bytes bigint NOT NULL DEFAULT 0,
  file_mime_type text,
  points_awarded integer,
  feedback text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_homework_answers_unique UNIQUE (submission_id, question_id),
  CONSTRAINT learn_homework_answers_text_length CHECK (answer_text IS NULL OR char_length(answer_text) <= 20000),
  CONSTRAINT learn_homework_answers_file_name_length CHECK (file_name IS NULL OR char_length(file_name) <= 200),
  CONSTRAINT learn_homework_answers_file_size_valid CHECK (file_size_bytes >= 0),
  CONSTRAINT learn_homework_answers_points_valid CHECK (points_awarded IS NULL OR points_awarded >= 0),
  CONSTRAINT learn_homework_answers_feedback_length CHECK (char_length(feedback) <= 2000)
);
CREATE INDEX learn_homework_answers_submission_idx ON learn_homework_answers (submission_id);

-- Replaced or deleted homework answer files go into learn_file_trash so the existing
-- hourly Learn cleanup deletes them from private Cloudinary raw storage.
CREATE FUNCTION learn_homework_answers_trash_file() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.file_public_id IS NOT NULL THEN
      INSERT INTO learn_file_trash (public_id) VALUES (OLD.file_public_id) ON CONFLICT DO NOTHING;
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.file_public_id IS NOT NULL AND OLD.file_public_id IS DISTINCT FROM NEW.file_public_id THEN
    INSERT INTO learn_file_trash (public_id) VALUES (OLD.file_public_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER learn_homework_answers_trash_file_trigger
  AFTER DELETE OR UPDATE OF file_public_id ON learn_homework_answers
  FOR EACH ROW EXECUTE FUNCTION learn_homework_answers_trash_file();

-- Bell notices for homework lifecycle.
ALTER TABLE notifications DROP CONSTRAINT notifications_type_valid;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_valid CHECK (type IN (
  'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION',
  'COMMENT_LIKE', 'CONTENT_REMOVED', 'CONTENT_RESTORED', 'OPPORTUNITY_APPROVED',
  'OPPORTUNITY_REJECTED', 'ISSUE_REPORT_HANDLED',
  'LEARN_CLASS_INVITE', 'LEARN_CLASS_JOIN_REQUEST',
  'LEARN_CLASS_REQUEST_APPROVED', 'LEARN_CLASS_REQUEST_DECLINED',
  'LEARN_HOMEWORK_PUBLISHED', 'LEARN_HOMEWORK_GRADED',
  'LEARN_HOMEWORK_APPEALED', 'LEARN_HOMEWORK_APPEAL_RESOLVED'
));

-- migrate:down

DELETE FROM notifications WHERE type IN (
  'LEARN_HOMEWORK_PUBLISHED', 'LEARN_HOMEWORK_GRADED',
  'LEARN_HOMEWORK_APPEALED', 'LEARN_HOMEWORK_APPEAL_RESOLVED'
);
ALTER TABLE notifications DROP CONSTRAINT notifications_type_valid;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_valid CHECK (type IN (
  'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION',
  'COMMENT_LIKE', 'CONTENT_REMOVED', 'CONTENT_RESTORED', 'OPPORTUNITY_APPROVED',
  'OPPORTUNITY_REJECTED', 'ISSUE_REPORT_HANDLED',
  'LEARN_CLASS_INVITE', 'LEARN_CLASS_JOIN_REQUEST',
  'LEARN_CLASS_REQUEST_APPROVED', 'LEARN_CLASS_REQUEST_DECLINED'
));

DROP TRIGGER learn_homework_answers_trash_file_trigger ON learn_homework_answers;
DROP FUNCTION learn_homework_answers_trash_file();
DROP TABLE learn_homework_answers;
DROP TABLE learn_homework_submissions;
DROP TRIGGER learn_homework_questions_immutable_trigger ON learn_homework_questions;
DROP FUNCTION learn_homework_questions_immutable();
DROP TABLE learn_homework_questions;
DROP TABLE learn_homeworks;
