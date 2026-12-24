-- migrate:up

-- Who follows whom. One row per (follower, followee) pair.
--
-- Counts (followers / following) are not stored on users: they are counted from this
-- table through the indexes below, so they can never drift and following someone does
-- not touch the users row (and its updated_at). If counting ever becomes a hot spot,
-- add a counter table kept up to date by triggers on this table.
CREATE TABLE follows (
  follower_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  followee_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),

  -- One follow per pair; also serves "does A follow B?" and "who does A follow?".
  CONSTRAINT follows_pkey PRIMARY KEY (follower_id, followee_id),
  CONSTRAINT follows_not_self CHECK (follower_id <> followee_id)
);

-- "Followers of X, newest first" (and counting them).
CREATE INDEX follows_followee_newest_idx
  ON follows (followee_id, created_at DESC, follower_id DESC);

-- "X follows, newest first" (and counting them).
CREATE INDEX follows_follower_newest_idx
  ON follows (follower_id, created_at DESC, followee_id DESC);

-- migrate:down

DROP TABLE follows;
