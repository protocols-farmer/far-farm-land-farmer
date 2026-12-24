-- migrate:up

-- Drafts. A post is a DRAFT while published_at is NULL: only its author can see it,
-- nobody can like, save, share, view-count or comment on it. Publishing sets
-- published_at once; a published post never goes back to being a draft (other people
-- may already have liked, saved or commented on it).
ALTER TABLE posts ADD COLUMN published_at timestamptz;

-- Every post that exists already is public: it was published when it was created.
-- The updated_at trigger is switched off for this one backfill, so old posts don't all
-- look edited "just now".
ALTER TABLE posts DISABLE TRIGGER posts_set_updated_at;
UPDATE posts SET published_at = created_at;
ALTER TABLE posts ENABLE TRIGGER posts_set_updated_at;

ALTER TABLE posts
  ADD CONSTRAINT posts_published_after_created CHECK (published_at IS NULL OR published_at >= created_at);

-- Feeds are sorted by the PUBLISH date (a draft written last month and published today
-- is new today). They only ever read published posts, so the indexes are partial.
DROP INDEX posts_newest_idx;
DROP INDEX posts_category_newest_idx;
DROP INDEX posts_author_newest_idx;
CREATE INDEX posts_published_newest_idx
  ON posts (published_at DESC, id DESC)
  WHERE published_at IS NOT NULL;
CREATE INDEX posts_published_category_newest_idx
  ON posts (category, published_at DESC, id DESC)
  WHERE published_at IS NOT NULL;
CREATE INDEX posts_published_author_newest_idx
  ON posts (author_id, published_at DESC, id DESC)
  WHERE published_at IS NOT NULL;
-- "My drafts", sorted by when they were started.
CREATE INDEX posts_author_drafts_idx
  ON posts (author_id, created_at DESC, id DESC)
  WHERE published_at IS NULL;

-- migrate:down

DROP INDEX posts_author_drafts_idx;
DROP INDEX posts_published_author_newest_idx;
DROP INDEX posts_published_category_newest_idx;
DROP INDEX posts_published_newest_idx;
CREATE INDEX posts_newest_idx ON posts (created_at DESC, id DESC);
CREATE INDEX posts_category_newest_idx ON posts (category, created_at DESC, id DESC);
CREATE INDEX posts_author_newest_idx ON posts (author_id, created_at DESC, id DESC);
ALTER TABLE posts DROP CONSTRAINT posts_published_after_created;
-- Without the column every post would be public: drafts become public posts on
-- rollback. That is the only safe choice left (deleting them would lose work).
ALTER TABLE posts DROP COLUMN published_at;
