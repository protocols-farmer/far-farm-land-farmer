-- migrate:up

-- Better post search:
--   * tags are searched too (copied onto the post as text, kept in step by a trigger);
--   * every word is matched three ways: as typed, as a prefix ("java" finds
--     "javascript", "irrigat" finds "irrigation") and by its English root ("watering"
--     finds "water");
--   * small typos in titles are forgiven ("javscript", "raspbery") with trigrams;
--   * author names are searched through their own small index.
-- Everything goes through indexes: a search reads the matching posts, never the whole
-- table (see search_post_ids below).

-- pg_trgm is a "trusted" extension: the database owner can add it (no superuser).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- --- Tags as text on the post ---------------------------------------------------------
-- A generated column can only read its own row, so the tag names live on the post.
-- "raspberry-pi esp32 sensors"
ALTER TABLE posts ADD COLUMN tag_names text NOT NULL DEFAULT '';

-- Fill it for the posts that exist. The updated_at trigger is switched off for this one
-- backfill, so old posts don't all look edited "just now".
ALTER TABLE posts DISABLE TRIGGER posts_set_updated_at;
UPDATE posts p
   SET tag_names = COALESCE(
         (SELECT string_agg(t.name, ' ' ORDER BY t.name)
            FROM post_tags pt
            JOIN tags t ON t.id = pt.tag_id
           WHERE pt.post_id = p.id),
         '');
ALTER TABLE posts ENABLE TRIGGER posts_set_updated_at;

-- Statement level (with transition tables): adding 10 tags in one INSERT rewrites the
-- post once, not 10 times. The app adds and removes a post's tags in one statement each.
CREATE FUNCTION sync_post_tag_names_after_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE posts p
     SET tag_names = COALESCE(
           (SELECT string_agg(t.name, ' ' ORDER BY t.name)
              FROM post_tags pt
              JOIN tags t ON t.id = pt.tag_id
             WHERE pt.post_id = p.id),
           '')
   WHERE p.id IN (SELECT DISTINCT added.post_id FROM added);
  RETURN NULL;
END;
$$;

CREATE FUNCTION sync_post_tag_names_after_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- When the post itself is being deleted (cascade), it is already gone: 0 rows.
  UPDATE posts p
     SET tag_names = COALESCE(
           (SELECT string_agg(t.name, ' ' ORDER BY t.name)
              FROM post_tags pt
              JOIN tags t ON t.id = pt.tag_id
             WHERE pt.post_id = p.id),
           '')
   WHERE p.id IN (SELECT DISTINCT removed.post_id FROM removed);
  RETURN NULL;
END;
$$;

CREATE TRIGGER post_tags_sync_names_on_insert
  AFTER INSERT ON post_tags
  REFERENCING NEW TABLE AS added
  FOR EACH STATEMENT EXECUTE FUNCTION sync_post_tag_names_after_insert();

CREATE TRIGGER post_tags_sync_names_on_delete
  AFTER DELETE ON post_tags
  REFERENCING OLD TABLE AS removed
  FOR EACH STATEMENT EXECUTE FUNCTION sync_post_tag_names_after_delete();

-- --- The search vector ------------------------------------------------------------------
-- Weights (used by "Best match"): title A, tags B, description C, content D.
-- Each field is indexed twice:
--   'english' = word roots without stop words ("watering" -> "water");
--   'simple'  = the words as written, so a prefix search can find them ("java" -> "javascript").
-- The text parser skips the HTML tags in the content.
DROP INDEX posts_search_idx;
ALTER TABLE posts DROP COLUMN search_vector;
ALTER TABLE posts ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', title), 'A') ||
  setweight(to_tsvector('simple', title), 'A') ||
  setweight(to_tsvector('english', tag_names), 'B') ||
  setweight(to_tsvector('simple', tag_names), 'B') ||
  setweight(to_tsvector('english', description), 'C') ||
  setweight(to_tsvector('simple', description), 'C') ||
  setweight(to_tsvector('english', content), 'D') ||
  setweight(to_tsvector('simple', content), 'D')
) STORED;
CREATE INDEX posts_search_idx ON posts USING gin (search_vector);

-- Typos in titles: "javscript" <% "Learning JavaScript".
CREATE INDEX posts_title_trgm_idx ON posts USING gin (title gin_trgm_ops);

-- --- Turning what people type into a query ----------------------------------------------
-- "watering java" -> ('watering':* | 'water') & ('java':* | 'java')
-- Rules:
--   * only letters and numbers count; everything else separates words;
--   * at most 8 words;
--   * English stop words ("the", "how", "to") are skipped, unless they are all there is;
--   * one-letter words match exactly ("c" must not find every word starting with c).
-- Returns NULL when nothing searchable is left.
CREATE FUNCTION post_search_query(search text) RETURNS tsquery
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
DECLARE
  words text[];
  word text;
  kept_words text[] := ARRAY[]::text[];
  word_query tsquery;
  english_query tsquery;
  result tsquery := NULL;
BEGIN
  words := regexp_split_to_array(lower(search), '[^[:alnum:]]+');

  FOREACH word IN ARRAY words LOOP
    IF word = '' THEN
      CONTINUE;
    END IF;
    IF cardinality(kept_words) >= 8 THEN
      EXIT;
    END IF;
    kept_words := kept_words || word;
  END LOOP;

  FOREACH word IN ARRAY kept_words LOOP
    english_query := to_tsquery('english', word);
    -- A stop word: skip it, unless it is the only word.
    IF numnode(english_query) = 0 AND cardinality(kept_words) > 1 THEN
      CONTINUE;
    END IF;

    IF char_length(word) = 1 THEN
      word_query := to_tsquery('simple', word);
    ELSE
      word_query := to_tsquery('simple', word || ':*');
    END IF;
    IF numnode(english_query) > 0 THEN
      word_query := word_query || english_query;
    END IF;

    IF result IS NULL THEN
      result := word_query;
    ELSE
      result := result && word_query;
    END IF;
  END LOOP;

  RETURN result;
END;
$$;

-- --- Authors ----------------------------------------------------------------------------
-- "john.doe" / "John Doe": dots and underscores split the username into words.
CREATE FUNCTION user_name_search_vector(username text, display_name text) RETURNS tsvector
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT to_tsvector('simple', translate(username, '._', '  ') || ' ' || username || ' ' || display_name)
$$;

CREATE INDEX users_name_search_idx ON users USING gin (user_name_search_vector(username, display_name));

-- --- Which posts match a search ---------------------------------------------------------
-- The ids of every post a search matches; the list query applies its filters and sort
-- on top. Three lookups, each on its own index:
--   1. the text: title, tags, description, content (posts_search_idx);
--   2. typos in titles (posts_title_trgm_idx), but only as a FALLBACK, when the text
--      found fewer than 12 posts, and only for 4+ characters. A typo lookup on a common
--      word reads thousands of titles for nothing: search engines do the same;
--   3. posts by up to 50 authors whose name matches (users_name_search_idx, then the
--      published author index).
--
-- Why a function with planner settings: a post's search_vector is large and stored
-- compressed out of line, and the planner doesn't count the cost of unpacking it. On a
-- big table it then prefers reading every post over the index: measured on 55,000 posts,
-- a search for a word nobody used took 2.1 s instead of 0.5 ms. SET applies only while
-- this function runs, so it forces the index lookups here and changes nothing else.
-- UNION ALL: the list query's IN already ignores repeated ids.
CREATE FUNCTION search_post_ids(search text) RETURNS TABLE (post_id uuid)
LANGUAGE sql STABLE STRICT PARALLEL SAFE
SET enable_seqscan = off
SET enable_indexscan = off
AS $$
  WITH text_matches AS MATERIALIZED (
    SELECT p.id
      FROM posts p
     WHERE p.search_vector @@ post_search_query(search)
  )
  SELECT tm.id
    FROM text_matches tm
  UNION ALL
  SELECT p.id
    FROM posts p
   WHERE char_length(search) >= 4
     AND (SELECT count(*) FROM (SELECT 1 FROM text_matches LIMIT 12) few) < 12
     AND search <% p.title
  UNION ALL
  SELECT p.id
    FROM posts p
   WHERE p.published_at IS NOT NULL
     AND p.author_id = ANY (
           ARRAY(
             SELECT u.id
               FROM users u
              WHERE user_name_search_vector(u.username, u.display_name) @@ post_search_query(search)
              LIMIT 50
           )
         )
$$;

-- migrate:down

DROP FUNCTION search_post_ids(text);
DROP INDEX users_name_search_idx;
DROP FUNCTION user_name_search_vector(text, text);
DROP FUNCTION post_search_query(text);
DROP INDEX posts_title_trgm_idx;
DROP INDEX posts_search_idx;
ALTER TABLE posts DROP COLUMN search_vector;
ALTER TABLE posts ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('english', title), 'A') ||
  setweight(to_tsvector('english', description), 'B') ||
  setweight(to_tsvector('english', content), 'C')
) STORED;
CREATE INDEX posts_search_idx ON posts USING gin (search_vector);
DROP TRIGGER post_tags_sync_names_on_delete ON post_tags;
DROP TRIGGER post_tags_sync_names_on_insert ON post_tags;
DROP FUNCTION sync_post_tag_names_after_delete();
DROP FUNCTION sync_post_tag_names_after_insert();
ALTER TABLE posts DROP COLUMN tag_names;
-- pg_trgm is left installed: other things may use it, and it costs nothing.
