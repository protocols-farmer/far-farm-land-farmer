-- migrate:up

-- One row per post. Every category (project, guide, blog, ...) shares these columns;
-- category-specific parts (guide steps, project journey) get their own tables later.
CREATE TABLE posts (
  -- uuidv7 is time ordered: new posts land at the end of the primary key index.
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- Deleting an account deletes its posts. (Their Cloudinary images are removed by
  -- the app, not by the database.)
  author_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,

  -- text + CHECK instead of an ENUM, like users.role: adding a category later is
  -- one plain ALTER of the constraint.
  category text NOT NULL,
  title text NOT NULL,
  description text NOT NULL,
  -- Rich text from the editor, stored as HTML that was SANITIZED by the app before
  -- it was saved. Never store unsanitized HTML here.
  content text NOT NULL,
  external_link text,
  github_link text,

  -- Full-text search over title (weight A), description (weight B) and content
  -- (weight C; the text parser skips the HTML tags). Generated, so it can never be out
  -- of date.
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', title), 'A') ||
    setweight(to_tsvector('english', description), 'B') ||
    setweight(to_tsvector('english', content), 'C')
  ) STORED,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- The same rules are enforced by zod in the app (src/features/posts/posts.schema.ts).
  CONSTRAINT posts_category_valid CHECK (
    category IN ('PROJECT', 'GUIDE', 'BLOG', 'ARTICLE', 'RESOURCE', 'SHOWCASE', 'DISCUSSION')
  ),
  CONSTRAINT posts_title_length CHECK (char_length(title) BETWEEN 5 AND 150),
  CONSTRAINT posts_description_length CHECK (char_length(description) BETWEEN 10 AND 300),
  CONSTRAINT posts_content_length CHECK (char_length(content) BETWEEN 1 AND 200000),
  CONSTRAINT posts_external_link_length CHECK (external_link IS NULL OR char_length(external_link) <= 2048),
  CONSTRAINT posts_github_link_length CHECK (github_link IS NULL OR char_length(github_link) <= 2048)
);

CREATE TRIGGER posts_set_updated_at
  BEFORE UPDATE ON posts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Feeds, newest first or oldest first: all posts, one category, one author.
CREATE INDEX posts_newest_idx ON posts (created_at DESC, id DESC);
CREATE INDEX posts_category_newest_idx ON posts (category, created_at DESC, id DESC);
CREATE INDEX posts_author_newest_idx ON posts (author_id, created_at DESC, id DESC);
-- Sorted by title (A-Z and Z-A).
CREATE INDEX posts_title_idx ON posts (title, id);
-- Search.
CREATE INDEX posts_search_idx ON posts USING gin (search_vector);

-- Counters live in their own small table, not on posts:
--   * a like or a view must not fire the posts updated_at trigger;
--   * hot counter updates don't rewrite (or lock) the wide posts row with its content.
-- They are changed in the same transaction as the row they count (a like, a save), so
-- they never drift.
CREATE TABLE post_stats (
  post_id uuid PRIMARY KEY REFERENCES posts (id) ON DELETE CASCADE,
  likes_count bigint NOT NULL DEFAULT 0,
  saves_count bigint NOT NULL DEFAULT 0,
  shares_count bigint NOT NULL DEFAULT 0,
  views_count bigint NOT NULL DEFAULT 0,

  CONSTRAINT post_stats_likes_not_negative CHECK (likes_count >= 0),
  CONSTRAINT post_stats_saves_not_negative CHECK (saves_count >= 0),
  CONSTRAINT post_stats_shares_not_negative CHECK (shares_count >= 0),
  CONSTRAINT post_stats_views_not_negative CHECK (views_count >= 0)
);

-- migrate:down

DROP TABLE post_stats;
DROP TABLE posts;
