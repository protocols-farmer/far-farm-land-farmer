-- migrate:up

-- Comments on posts, threaded up to 5 levels deep (depth 1 = on the post itself).
-- A reply to a depth-5 comment is stored as its sibling (also depth 5): the app does
-- that, the CHECK only guards the range.
--
-- Loading is one level at a time, a page at a time (never the whole tree), so every
-- count a page needs is STORED here and kept right by triggers:
--   replies_count  direct replies of this comment (including "[deleted]" ones)
--   likes_count    rows in comment_likes
--   post_stats.comments_count  comments of the post that are not deleted
--
-- Deleting a comment that has replies keeps it as a "[deleted]" placeholder
-- (deleted_at set, body emptied, author removed) so the thread stays readable.
-- A comment without replies is removed for real.
--
-- Comments survive their author's account deletion (author_id SET NULL), like posts.
CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  -- NULL = a comment on the post; otherwise a reply.
  parent_id uuid REFERENCES comments (id) ON DELETE CASCADE,
  author_id uuid REFERENCES users (id) ON DELETE SET NULL,
  depth smallint NOT NULL,
  -- Plain text (no HTML). Empty only for a "[deleted]" placeholder.
  body text NOT NULL,
  replies_count integer NOT NULL DEFAULT 0,
  likes_count integer NOT NULL DEFAULT 0,
  -- Set when the author changes the text.
  edited_at timestamptz,
  -- Set when the comment became a "[deleted]" placeholder.
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- The same rules are enforced by zod in the app (src/features/comments/comments.schema.ts).
  CONSTRAINT comments_depth_range CHECK (depth BETWEEN 1 AND 5),
  CONSTRAINT comments_parent_matches_depth CHECK ((parent_id IS NULL) = (depth = 1)),
  CONSTRAINT comments_body_valid CHECK (
    (deleted_at IS NULL AND char_length(body) BETWEEN 1 AND 2000)
    OR
    (deleted_at IS NOT NULL AND body = '')
  ),
  CONSTRAINT comments_replies_count_not_negative CHECK (replies_count >= 0),
  CONSTRAINT comments_likes_count_not_negative CHECK (likes_count >= 0)
);

CREATE TRIGGER comments_set_updated_at
  BEFORE UPDATE ON comments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- "Comments on post X, newest first" and "... most liked first" (top level only).
CREATE INDEX comments_post_newest_idx
  ON comments (post_id, created_at DESC, id DESC)
  WHERE parent_id IS NULL;
CREATE INDEX comments_post_top_idx
  ON comments (post_id, likes_count DESC, id DESC)
  WHERE parent_id IS NULL;
-- "Replies of comment X, oldest first" (also used by the parent_id foreign key).
CREATE INDEX comments_parent_oldest_idx
  ON comments (parent_id, created_at, id);
-- "Comments written by user X" (account pages, moderation; also used by the FK).
CREATE INDEX comments_author_idx
  ON comments (author_id);

-- Likes on comments (no dislikes).
CREATE TABLE comment_likes (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  comment_id uuid NOT NULL REFERENCES comments (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, comment_id)
);

CREATE INDEX comment_likes_comment_idx ON comment_likes (comment_id);

-- People @mentioned in a comment, by id, so a mention keeps pointing at the same
-- person after they change their username. mentioned_as is the text that was
-- written ("john" for "@john"), so the client can find it in the body.
CREATE TABLE comment_mentions (
  comment_id uuid NOT NULL REFERENCES comments (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  mentioned_as text NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

-- "Where was user X mentioned" (future notifications; also used by the FK).
CREATE INDEX comment_mentions_user_idx ON comment_mentions (user_id);

-- Comment count of each post, next to its other counters.
ALTER TABLE post_stats
  ADD COLUMN comments_count bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT post_stats_comments_count_not_negative CHECK (comments_count >= 0);

-- --- Counters --------------------------------------------------------------------
-- When a whole post (or a whole thread) is deleted, the rows these UPDATEs aim at may
-- already be gone in the same statement: then they simply change nothing.

CREATE FUNCTION comments_update_counts() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.parent_id IS NOT NULL THEN
      UPDATE comments SET replies_count = replies_count + 1 WHERE id = NEW.parent_id;
    END IF;
    UPDATE post_stats SET comments_count = comments_count + 1 WHERE post_id = NEW.post_id;
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.parent_id IS NOT NULL THEN
      UPDATE comments SET replies_count = replies_count - 1 WHERE id = OLD.parent_id;
    END IF;
    -- A placeholder was already taken off the count when it was deleted.
    IF OLD.deleted_at IS NULL THEN
      UPDATE post_stats SET comments_count = comments_count - 1 WHERE post_id = OLD.post_id;
    END IF;
    RETURN NULL;
  END IF;

  -- UPDATE: a comment became a "[deleted]" placeholder.
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE post_stats SET comments_count = comments_count - 1 WHERE post_id = NEW.post_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER comments_update_counts_on_insert_delete
  AFTER INSERT OR DELETE ON comments
  FOR EACH ROW EXECUTE FUNCTION comments_update_counts();

CREATE TRIGGER comments_update_counts_on_soft_delete
  AFTER UPDATE OF deleted_at ON comments
  FOR EACH ROW EXECUTE FUNCTION comments_update_counts();

CREATE FUNCTION comment_likes_update_count() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE comments SET likes_count = likes_count + 1 WHERE id = NEW.comment_id;
    RETURN NULL;
  END IF;
  UPDATE comments SET likes_count = likes_count - 1 WHERE id = OLD.comment_id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER comment_likes_update_count
  AFTER INSERT OR DELETE ON comment_likes
  FOR EACH ROW EXECUTE FUNCTION comment_likes_update_count();

-- migrate:down

DROP TRIGGER comment_likes_update_count ON comment_likes;
DROP FUNCTION comment_likes_update_count();
DROP TRIGGER comments_update_counts_on_soft_delete ON comments;
DROP TRIGGER comments_update_counts_on_insert_delete ON comments;
DROP FUNCTION comments_update_counts();
ALTER TABLE post_stats
  DROP CONSTRAINT post_stats_comments_count_not_negative,
  DROP COLUMN comments_count;
DROP TABLE comment_mentions;
DROP TABLE comment_likes;
DROP TABLE comments;
