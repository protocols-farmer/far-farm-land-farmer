-- migrate:up

-- The steps of a GUIDE post, in order. Each step has ordered sections.
-- Positions are 1..n without gaps, kept by the app inside one transaction per change.
CREATE TABLE guide_steps (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  title text NOT NULL,
  -- Rich text from the editor, SANITIZED by the app before it is saved.
  description text NOT NULL,
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- The same rules are enforced by zod in the app (src/features/posts/posts.schema.ts).
  CONSTRAINT guide_steps_title_length CHECK (char_length(title) BETWEEN 3 AND 150),
  CONSTRAINT guide_steps_description_length CHECK (char_length(description) BETWEEN 1 AND 10000),
  CONSTRAINT guide_steps_position_positive CHECK (position >= 1),
  -- Checked at COMMIT, so moving a step can shift the others inside one transaction.
  -- Also serves "steps of post X in order".
  CONSTRAINT guide_steps_post_position_key UNIQUE (post_id, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TRIGGER guide_steps_set_updated_at
  BEFORE UPDATE ON guide_steps
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE guide_sections (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  step_id uuid NOT NULL REFERENCES guide_steps (id) ON DELETE CASCADE,
  -- Optional heading of the section.
  title text,
  -- Rich text from the editor, SANITIZED by the app before it is saved.
  content text NOT NULL,
  -- A YouTube link (the frontend embeds YouTube only).
  video_url text,
  -- One optional image in Cloudinary.
  image_url text,
  image_public_id text,
  image_width integer,
  image_height integer,
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT guide_sections_title_length CHECK (title IS NULL OR char_length(title) BETWEEN 3 AND 150),
  CONSTRAINT guide_sections_content_length CHECK (char_length(content) BETWEEN 1 AND 100000),
  CONSTRAINT guide_sections_video_url_length CHECK (video_url IS NULL OR char_length(video_url) <= 2048),
  -- The four image columns are all set or all NULL.
  CONSTRAINT guide_sections_image_complete CHECK (
    (image_url IS NULL AND image_public_id IS NULL AND image_width IS NULL AND image_height IS NULL)
    OR
    (image_url IS NOT NULL AND image_public_id IS NOT NULL AND image_width > 0 AND image_height > 0)
  ),
  CONSTRAINT guide_sections_position_positive CHECK (position >= 1),
  CONSTRAINT guide_sections_step_position_key UNIQUE (step_id, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TRIGGER guide_sections_set_updated_at
  BEFORE UPDATE ON guide_sections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- migrate:down

DROP TABLE guide_sections;
DROP TABLE guide_steps;
