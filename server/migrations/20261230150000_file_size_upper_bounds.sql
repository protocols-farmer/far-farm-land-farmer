-- migrate:up

-- Enforce upper bounds on stored file byte counts across all attachment tables,
-- matching the backend multer/service limits.

ALTER TABLE chat_attachments
  DROP CONSTRAINT IF EXISTS chat_attachments_size_positive,
  ADD CONSTRAINT chat_attachments_size_positive
    CHECK (size_bytes > 0 AND size_bytes <= 10485760);

ALTER TABLE issue_report_attachments
  DROP CONSTRAINT IF EXISTS issue_report_attachments_size_valid,
  ADD CONSTRAINT issue_report_attachments_size_valid
    CHECK (
      (kind = 'image' AND size_bytes > 0 AND size_bytes <= 8388608)
      OR (kind = 'text' AND size_bytes > 0 AND size_bytes <= 1048576)
    );

ALTER TABLE learn_documents
  DROP CONSTRAINT IF EXISTS learn_documents_size_valid,
  ADD CONSTRAINT learn_documents_size_valid
    CHECK (file_size_bytes >= 0 AND file_size_bytes <= 26214400);

ALTER TABLE learn_homeworks
  DROP CONSTRAINT IF EXISTS learn_homeworks_qfile_size_valid,
  ADD CONSTRAINT learn_homeworks_qfile_size_valid
    CHECK (question_file_size_bytes >= 0 AND question_file_size_bytes <= 26214400);

ALTER TABLE learn_homework_reference_files
  DROP CONSTRAINT IF EXISTS learn_homework_ref_files_size_valid,
  ADD CONSTRAINT learn_homework_ref_files_size_valid
    CHECK (file_size_bytes > 0 AND file_size_bytes <= 26214400);

ALTER TABLE learn_homework_answer_files
  DROP CONSTRAINT IF EXISTS learn_homework_answer_files_size_valid,
  ADD CONSTRAINT learn_homework_answer_files_size_valid
    CHECK (file_size_bytes > 0 AND file_size_bytes <= 26214400);

-- migrate:down

ALTER TABLE learn_homework_answer_files
  DROP CONSTRAINT IF EXISTS learn_homework_answer_files_size_valid,
  ADD CONSTRAINT learn_homework_answer_files_size_valid
    CHECK (file_size_bytes > 0);

ALTER TABLE learn_homework_reference_files
  DROP CONSTRAINT IF EXISTS learn_homework_ref_files_size_valid,
  ADD CONSTRAINT learn_homework_ref_files_size_valid
    CHECK (file_size_bytes >= 0);

ALTER TABLE learn_homeworks
  DROP CONSTRAINT IF EXISTS learn_homeworks_qfile_size_valid,
  ADD CONSTRAINT learn_homeworks_qfile_size_valid
    CHECK (question_file_size_bytes >= 0);

ALTER TABLE learn_documents
  DROP CONSTRAINT IF EXISTS learn_documents_size_valid,
  ADD CONSTRAINT learn_documents_size_valid
    CHECK (file_size_bytes >= 0);

ALTER TABLE issue_report_attachments
  DROP CONSTRAINT IF EXISTS issue_report_attachments_size_valid,
  ADD CONSTRAINT issue_report_attachments_size_valid
    CHECK (size_bytes > 0);

ALTER TABLE chat_attachments
  DROP CONSTRAINT IF EXISTS chat_attachments_size_positive,
  ADD CONSTRAINT chat_attachments_size_positive
    CHECK (size_bytes > 0);
