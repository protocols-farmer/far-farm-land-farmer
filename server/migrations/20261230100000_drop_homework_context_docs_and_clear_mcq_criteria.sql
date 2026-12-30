-- migrate:up

-- 1. Drop the unused homework class-shelf context documents join table (AI grading uses marking scheme files & written rubrics only).
DROP TABLE IF EXISTS learn_homework_context_documents;

-- 2. Clear any leftover grading_criteria on multiple-choice questions (MCQs are always auto-graded).
UPDATE learn_homework_rubrics r
   SET grading_criteria = ''
  FROM learn_homework_questions q
 WHERE r.question_id = q.id
   AND q.kind = 'mcq'
   AND r.grading_criteria <> '';

-- migrate:down

CREATE TABLE IF NOT EXISTS learn_homework_context_documents (
  homework_id uuid NOT NULL REFERENCES learn_homeworks (id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES learn_documents (id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (homework_id, document_id)
);

CREATE INDEX IF NOT EXISTS learn_homework_context_documents_doc_idx
  ON learn_homework_context_documents (document_id);
