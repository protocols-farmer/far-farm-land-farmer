-- migrate:up

-- Phase 4 polish:
--   1. Class bans (learn_class_bans): owners can ban a member from a class, which
--      removes them from the class + chat room, cancels pending invites/requests, and
--      blocks re-joining by link or invite until the owner unbans them.
--   2. Teacher Question-Sheet attachment on homework (learn_homeworks.question_file_*):
--      optional PDF/DOCX/TXT/MD uploaded by the owner in draft, readable/downloadable
--      by students once published, and fed into AI Suggest Rubrics & AI Grading.

CREATE TABLE learn_class_bans (
  class_id uuid NOT NULL REFERENCES learn_classes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  banned_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (class_id, user_id),
  CONSTRAINT learn_class_bans_reason_length CHECK (char_length(reason) <= 300)
);
CREATE INDEX learn_class_bans_user_idx ON learn_class_bans (user_id);
CREATE INDEX learn_class_bans_class_idx ON learn_class_bans (class_id, created_at DESC);

ALTER TABLE learn_homeworks
  ADD COLUMN question_file_public_id text,
  ADD COLUMN question_file_name text,
  ADD COLUMN question_file_size_bytes bigint NOT NULL DEFAULT 0,
  ADD COLUMN question_file_mime_type text,
  ADD COLUMN question_file_extracted_text text NOT NULL DEFAULT '',
  ADD CONSTRAINT learn_homeworks_qfile_name_length CHECK (
    question_file_name IS NULL OR char_length(question_file_name) BETWEEN 1 AND 255
  ),
  ADD CONSTRAINT learn_homeworks_qfile_size_valid CHECK (question_file_size_bytes >= 0);

CREATE FUNCTION learn_homeworks_trash_qfile() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.question_file_public_id IS NOT NULL THEN
      INSERT INTO learn_file_trash (public_id)
      VALUES (OLD.question_file_public_id)
      ON CONFLICT (public_id) DO NOTHING;
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.question_file_public_id IS NOT NULL AND OLD.question_file_public_id IS DISTINCT FROM NEW.question_file_public_id THEN
    INSERT INTO learn_file_trash (public_id)
    VALUES (OLD.question_file_public_id)
    ON CONFLICT (public_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER learn_homeworks_trash_qfile_trigger
  AFTER DELETE OR UPDATE OF question_file_public_id ON learn_homeworks
  FOR EACH ROW EXECUTE FUNCTION learn_homeworks_trash_qfile();

-- migrate:down

DROP TRIGGER IF EXISTS learn_homeworks_trash_qfile_trigger ON learn_homeworks;
DROP FUNCTION IF EXISTS learn_homeworks_trash_qfile();

ALTER TABLE learn_homeworks
  DROP CONSTRAINT IF EXISTS learn_homeworks_qfile_size_valid,
  DROP CONSTRAINT IF EXISTS learn_homeworks_qfile_name_length,
  DROP COLUMN IF EXISTS question_file_extracted_text,
  DROP COLUMN IF EXISTS question_file_mime_type,
  DROP COLUMN IF EXISTS question_file_size_bytes,
  DROP COLUMN IF EXISTS question_file_name,
  DROP COLUMN IF EXISTS question_file_public_id;

DROP TABLE IF EXISTS learn_class_bans;
