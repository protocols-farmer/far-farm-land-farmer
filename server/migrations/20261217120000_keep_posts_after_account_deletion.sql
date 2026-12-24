-- migrate:up

-- 1. Posts outlive their author. Deleting an account now keeps its posts; their
--    author_id becomes NULL and the API shows them as written by "Deleted user".
--    Nobody can edit such a post any more; moderators can still delete it.
ALTER TABLE posts ALTER COLUMN author_id DROP NOT NULL;
ALTER TABLE posts DROP CONSTRAINT posts_author_id_fkey;
ALTER TABLE posts
  ADD CONSTRAINT posts_author_id_fkey
  FOREIGN KEY (author_id) REFERENCES users (id) ON DELETE SET NULL;

-- 2. Like and save counters are kept by the DATABASE, not the app. A deleted account
--    takes its post_likes / post_saves rows with it (ON DELETE CASCADE), without any app
--    code running: only a trigger sees those deletes, so only a trigger can keep
--    post_stats right. The app just inserts or deletes the like / save row.
CREATE FUNCTION post_likes_update_count() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE post_stats SET likes_count = likes_count + 1 WHERE post_id = NEW.post_id;
    RETURN NEW;
  END IF;
  -- DELETE. When the post itself is being deleted, its post_stats row may already be
  -- gone: then this updates nothing, which is fine.
  UPDATE post_stats SET likes_count = likes_count - 1 WHERE post_id = OLD.post_id;
  RETURN OLD;
END;
$$;

CREATE TRIGGER post_likes_count
  AFTER INSERT OR DELETE ON post_likes
  FOR EACH ROW EXECUTE FUNCTION post_likes_update_count();

CREATE FUNCTION post_saves_update_count() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE post_stats SET saves_count = saves_count + 1 WHERE post_id = NEW.post_id;
    RETURN NEW;
  END IF;
  UPDATE post_stats SET saves_count = saves_count - 1 WHERE post_id = OLD.post_id;
  RETURN OLD;
END;
$$;

CREATE TRIGGER post_saves_count
  AFTER INSERT OR DELETE ON post_saves
  FOR EACH ROW EXECUTE FUNCTION post_saves_update_count();

-- Recount once, in case anything drifted before the triggers existed.
UPDATE post_stats s
   SET likes_count = (SELECT count(*) FROM post_likes l WHERE l.post_id = s.post_id),
       saves_count = (SELECT count(*) FROM post_saves sv WHERE sv.post_id = s.post_id);

-- migrate:down

DROP TRIGGER post_saves_count ON post_saves;
DROP FUNCTION post_saves_update_count();
DROP TRIGGER post_likes_count ON post_likes;
DROP FUNCTION post_likes_update_count();

-- Posts whose author is gone can't satisfy NOT NULL again: they are deleted. Their
-- Cloudinary images are NOT deleted by this (SQL can't reach Cloudinary): clean them up
-- by hand if you ever roll this back with such posts present.
DELETE FROM posts WHERE author_id IS NULL;
ALTER TABLE posts DROP CONSTRAINT posts_author_id_fkey;
ALTER TABLE posts
  ADD CONSTRAINT posts_author_id_fkey
  FOREIGN KEY (author_id) REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE posts ALTER COLUMN author_id SET NOT NULL;
