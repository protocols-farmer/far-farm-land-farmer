-- migrate:up

-- The journey (changelog) of a PROJECT post: one entry per release / milestone,
-- shown newest first by its date.
CREATE TABLE project_journey_entries (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  -- Free text such as "v1.2.0" or "Beta 3".
  version text NOT NULL,
  -- The day it happened (chosen by the author, can be in the past).
  entry_date date NOT NULL,
  title text NOT NULL,
  -- Plain text (no HTML).
  description text NOT NULL,
  category text NOT NULL,
  -- One optional image in Cloudinary.
  image_url text,
  image_public_id text,
  image_width integer,
  image_height integer,
  -- One optional link: a GitHub commit / release or any website.
  link_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- The same rules are enforced by zod in the app (src/features/posts/posts.schema.ts).
  CONSTRAINT project_journey_entries_version_length CHECK (char_length(version) BETWEEN 1 AND 50),
  CONSTRAINT project_journey_entries_title_length CHECK (char_length(title) BETWEEN 3 AND 255),
  CONSTRAINT project_journey_entries_description_length CHECK (char_length(description) BETWEEN 10 AND 2000),
  CONSTRAINT project_journey_entries_category_valid CHECK (
    category IN ('FEATURE', 'BUG_FIX', 'REFACTOR', 'DEPLOYMENT', 'DOCUMENTATION', 'CHORE', 'OTHER')
  ),
  CONSTRAINT project_journey_entries_link_length CHECK (link_url IS NULL OR char_length(link_url) <= 2048),
  CONSTRAINT project_journey_entries_image_complete CHECK (
    (image_url IS NULL AND image_public_id IS NULL AND image_width IS NULL AND image_height IS NULL)
    OR
    (image_url IS NOT NULL AND image_public_id IS NOT NULL AND image_width > 0 AND image_height > 0)
  )
);

CREATE TRIGGER project_journey_entries_set_updated_at
  BEFORE UPDATE ON project_journey_entries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- "Journey of post X, newest first" (and counting its entries).
CREATE INDEX project_journey_entries_post_newest_idx
  ON project_journey_entries (post_id, entry_date DESC, created_at DESC, id DESC);

-- migrate:down

DROP TABLE project_journey_entries;
