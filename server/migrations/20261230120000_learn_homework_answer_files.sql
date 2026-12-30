-- migrate:up

-- Normalized child table for multi-file student answers (up to 5 files per file-upload question).
CREATE TABLE learn_homework_answer_files (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  answer_id uuid NOT NULL REFERENCES learn_homework_answers (id) ON DELETE CASCADE,
  file_public_id text NOT NULL,
  file_name text NOT NULL,
  file_size_bytes bigint NOT NULL DEFAULT 0,
  file_mime_type text NOT NULL,
  extracted_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT learn_homework_answer_files_name_length CHECK (char_length(file_name) BETWEEN 1 AND 200),
  CONSTRAINT learn_homework_answer_files_size_valid CHECK (file_size_bytes > 0)
);

CREATE INDEX learn_homework_answer_files_answer_idx
  ON learn_homework_answer_files (answer_id, created_at ASC, id ASC);

-- Queue deleted answer files into learn_file_trash automatically (individual remove, homework delete, class delete, account delete).
CREATE FUNCTION learn_homework_answer_files_trash() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.file_public_id IS NOT NULL THEN
    INSERT INTO learn_file_trash (public_id) VALUES (OLD.file_public_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER learn_homework_answer_files_trash_trigger
  AFTER DELETE ON learn_homework_answer_files
  FOR EACH ROW EXECUTE FUNCTION learn_homework_answer_files_trash();

-- Backfill any existing single-file answers before dropping legacy columns.
INSERT INTO learn_homework_answer_files
  (answer_id, file_public_id, file_name, file_size_bytes, file_mime_type, extracted_text, created_at)
SELECT id,
       file_public_id,
       COALESCE(NULLIF(file_name, ''), 'submission'),
       GREATEST(file_size_bytes, 1),
       COALESCE(NULLIF(file_mime_type, ''), 'application/octet-stream'),
       extracted_text,
       updated_at
  FROM learn_homework_answers
 WHERE file_public_id IS NOT NULL;

-- Drop legacy single-file trigger and columns from learn_homework_answers (zero dual-storage debt).
DROP TRIGGER IF EXISTS learn_homework_answers_trash_file_trigger ON learn_homework_answers;
DROP FUNCTION IF EXISTS learn_homework_answers_trash_file();

ALTER TABLE learn_homework_answers
  DROP CONSTRAINT IF EXISTS learn_homework_answers_file_name_length,
  DROP CONSTRAINT IF EXISTS learn_homework_answers_file_size_valid,
  DROP COLUMN IF EXISTS file_public_id,
  DROP COLUMN IF EXISTS file_name,
  DROP COLUMN IF EXISTS file_size_bytes,
  DROP COLUMN IF EXISTS file_mime_type,
  DROP COLUMN IF EXISTS extracted_text;

-- migrate:down

ALTER TABLE learn_homework_answers
  ADD COLUMN IF NOT EXISTS file_public_id text,
  ADD COLUMN IF NOT EXISTS file_name text,
  ADD COLUMN IF NOT EXISTS file_size_bytes bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS file_mime_type text,
  ADD COLUMN IF NOT EXISTS extracted_text text;

UPDATE learn_homework_answers a
   SET file_public_id = f.file_public_id,
       file_name = f.file_name,
       file_size_bytes = f.file_size_bytes,
       file_mime_type = f.file_mime_type,
       extracted_text = f.extracted_text
  FROM (
    SELECT DISTINCT ON (answer_id)
           answer_id, file_public_id, file_name, file_size_bytes, file_mime_type, extracted_text
      FROM learn_homework_answer_files
     ORDER BY answer_id, created_at DESC, id DESC
  ) f
 WHERE a.id = f.answer_id;

DROP TRIGGER IF EXISTS learn_homework_answer_files_trash_trigger ON learn_homework_answer_files;
DROP FUNCTION IF EXISTS learn_homework_answer_files_trash();
DROP TABLE IF EXISTS learn_homework_answer_files;

CREATE FUNCTION learn_homework_answers_trash_file() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.file_public_id IS NOT NULL AND OLD.file_public_id IS DISTINCT FROM NEW.file_public_id THEN
      INSERT INTO learn_file_trash (public_id) VALUES (OLD.file_public_id) ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.file_public_id IS NOT NULL THEN
    INSERT INTO learn_file_trash (public_id) VALUES (OLD.file_public_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER learn_homework_answers_trash_file_trigger
  AFTER DELETE OR UPDATE OF file_public_id ON learn_homework_answers
  FOR EACH ROW EXECUTE FUNCTION learn_homework_answers_trash_file();
