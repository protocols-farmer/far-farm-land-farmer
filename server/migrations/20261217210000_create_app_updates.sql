-- migrate:up

-- Updates: news about Far Farm Land itself (new versions, marketing, community news),
-- shown on /updates. Only content creators and both admin roles post them; they are
-- published at once (no review, no drafts).
--
-- Called app_updates (not "updates") so the table name never reads like the SQL
-- UPDATE statement.
--
-- content is MARKDOWN, stored as the author wrote it. The client turns it into HTML
-- and sanitizes that HTML before showing it.
--
-- Updates survive their author's account deletion (author_id SET NULL): the client
-- shows them as posted by Far Farm Land.
CREATE TABLE app_updates (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  author_id uuid REFERENCES users (id) ON DELETE SET NULL,
  title text NOT NULL,
  content text NOT NULL,
  category text NOT NULL,
  -- The app version this update is about, e.g. v1.2.0 or v1.0.0-rc.5. Always stored
  -- with a lowercase "v" in front. NULL = not about a version (marketing, community...).
  version text,
  published_at timestamptz NOT NULL DEFAULT now(),
  -- Set when the author (or an admin) changes the title, content, category or version.
  edited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- The same rules are enforced by zod in the app (src/features/updates/updates.schema.ts).
  CONSTRAINT app_updates_title_length CHECK (char_length(title) BETWEEN 5 AND 150),
  CONSTRAINT app_updates_content_length CHECK (char_length(content) BETWEEN 20 AND 5000),
  CONSTRAINT app_updates_category_valid CHECK (category IN ('APP_UPDATE', 'MARKETING', 'COMMUNITY')),
  CONSTRAINT app_updates_version_valid CHECK (
    version IS NULL
    OR (
      char_length(version) <= 20
      AND version ~ '^v[0-9]+\.[0-9]+(\.[0-9]+)?(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$'
    )
  )
);

CREATE TRIGGER app_updates_set_updated_at
  BEFORE UPDATE ON app_updates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- One update per version: the header shows "the latest version", so two updates
-- claiming the same version would be confusing. Case-insensitive (v1.0.0-RC.1 = v1.0.0-rc.1).
CREATE UNIQUE INDEX app_updates_version_unique
  ON app_updates (lower(version))
  WHERE version IS NOT NULL;

-- The list, newest first (with or without a category filter), and the latest version.
CREATE INDEX app_updates_published_idx ON app_updates (published_at DESC, id DESC);
CREATE INDEX app_updates_category_published_idx ON app_updates (category, published_at DESC, id DESC);
CREATE INDEX app_updates_versioned_published_idx
  ON app_updates (published_at DESC, id DESC)
  WHERE version IS NOT NULL;

-- "Updates by this author" is not a page, but deleting an account sets author_id to
-- NULL, which needs this index to stay fast.
CREATE INDEX app_updates_author_idx ON app_updates (author_id);

-- migrate:down

DROP TABLE app_updates;
