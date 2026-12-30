-- migrate:up

-- Learn Homework v2 workflow:
--   1. Allow TipTap HTML in homework instructions (up to 50,000 chars).
--   2. Separate private teacher grading (`graded`) from student-visible `released` marks,
--      with per-submission `can_appeal` control and `appeal_regrade_pending` tracking.
--   3. Add `learn_homework_appeals` history table for multi-round appeals, teacher comments,
--      approve-back-to-ungraded flow, and explicit allow/close re-appeal control.

ALTER TABLE learn_homeworks
  DROP CONSTRAINT IF EXISTS learn_homeworks_instructions_length,
  ADD CONSTRAINT learn_homeworks_instructions_length CHECK (char_length(instructions) <= 50000);

-- Update existing statuses before tightening constraint:
--   corrected -> released (can_appeal = true)
--   resolved  -> released (can_appeal = false)
ALTER TABLE learn_homework_submissions
  ADD COLUMN IF NOT EXISTS released_at timestamptz,
  ADD COLUMN IF NOT EXISTS released_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS can_appeal boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS appeal_regrade_pending boolean NOT NULL DEFAULT false;

ALTER TABLE learn_homework_submissions
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_status_valid;

UPDATE learn_homework_submissions
   SET released_at = coalesce(graded_at, updated_at),
       released_by = graded_by,
       can_appeal = true,
       status = 'released'
 WHERE status = 'corrected';

UPDATE learn_homework_submissions
   SET released_at = coalesce(resolved_at, graded_at, updated_at),
       released_by = coalesce(resolved_by, graded_by),
       can_appeal = false,
       status = 'released'
 WHERE status = 'resolved';

ALTER TABLE learn_homework_submissions
  ADD CONSTRAINT learn_homework_submissions_status_valid CHECK (
    status IN ('pending', 'submitted', 'graded', 'released', 'appealed')
  );

CREATE INDEX IF NOT EXISTS learn_homework_submissions_student_status_idx
  ON learn_homework_submissions (student_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS learn_homework_appeals (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  submission_id uuid NOT NULL REFERENCES learn_homework_submissions(id) ON DELETE CASCADE,
  homework_id uuid NOT NULL REFERENCES learn_homeworks(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  round_number integer NOT NULL DEFAULT 1,
  student_message text NOT NULL,
  previous_score integer,
  new_score integer,
  decision text NOT NULL DEFAULT 'pending',
  teacher_comment text NOT NULL DEFAULT '',
  allow_reappeal boolean,
  decided_by uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_homework_appeals_round_valid CHECK (round_number >= 1),
  CONSTRAINT learn_homework_appeals_message_length CHECK (char_length(student_message) BETWEEN 1 AND 2000),
  CONSTRAINT learn_homework_appeals_decision_valid CHECK (decision IN ('pending', 'approved', 'rejected')),
  CONSTRAINT learn_homework_appeals_comment_length CHECK (char_length(teacher_comment) <= 2000)
);

CREATE INDEX IF NOT EXISTS learn_homework_appeals_submission_idx
  ON learn_homework_appeals (submission_id, round_number DESC);
CREATE INDEX IF NOT EXISTS learn_homework_appeals_homework_decision_idx
  ON learn_homework_appeals (homework_id, decision, created_at DESC);
CREATE INDEX IF NOT EXISTS learn_homework_appeals_student_idx
  ON learn_homework_appeals (student_id, created_at DESC);

DROP TRIGGER IF EXISTS learn_homework_appeals_set_updated_at ON learn_homework_appeals;
CREATE TRIGGER learn_homework_appeals_set_updated_at
  BEFORE UPDATE ON learn_homework_appeals
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Backfill any legacy appeals from learn_homework_submissions into learn_homework_appeals.
INSERT INTO learn_homework_appeals (
  submission_id, homework_id, student_id, round_number, student_message,
  previous_score, new_score, decision, teacher_comment, allow_reappeal,
  decided_by, decided_at, created_at
)
SELECT s.id,
       s.homework_id,
       s.student_id,
       1,
       s.appeal_message,
       s.total_score,
       CASE WHEN s.resolved_at IS NOT NULL THEN s.total_score ELSE NULL END,
       CASE WHEN s.status = 'appealed' THEN 'pending' ELSE 'rejected' END,
       coalesce(s.resolution_note, ''),
       CASE WHEN s.status = 'appealed' THEN NULL ELSE false END,
       s.resolved_by,
       s.resolved_at,
       coalesce(s.appealed_at, s.updated_at)
  FROM learn_homework_submissions s
 WHERE s.appeal_message IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM learn_homework_appeals a WHERE a.submission_id = s.id);

-- migrate:down

DROP TABLE IF EXISTS learn_homework_appeals;

ALTER TABLE learn_homework_submissions
  DROP CONSTRAINT IF EXISTS learn_homework_submissions_status_valid;

UPDATE learn_homework_submissions
   SET status = CASE
     WHEN status = 'graded' THEN 'submitted'
     WHEN status = 'released' AND can_appeal = false THEN 'resolved'
     WHEN status = 'released' THEN 'corrected'
     ELSE status
   END;

ALTER TABLE learn_homework_submissions
  ADD CONSTRAINT learn_homework_submissions_status_valid CHECK (
    status IN ('pending', 'submitted', 'corrected', 'appealed', 'resolved')
  );

DROP INDEX IF EXISTS learn_homework_submissions_student_status_idx;

ALTER TABLE learn_homework_submissions
  DROP COLUMN IF EXISTS appeal_regrade_pending,
  DROP COLUMN IF EXISTS can_appeal,
  DROP COLUMN IF EXISTS released_by,
  DROP COLUMN IF EXISTS released_at;

ALTER TABLE learn_homeworks
  DROP CONSTRAINT IF EXISTS learn_homeworks_instructions_length,
  ADD CONSTRAINT learn_homeworks_instructions_length CHECK (char_length(instructions) <= 5000);
