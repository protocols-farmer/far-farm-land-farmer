-- migrate:up

-- Who liked which post. One row per (user, post). The count is kept in post_stats.
CREATE TABLE post_likes (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),

  -- Also serves "did user X like post Y?" and "posts user X liked".
  CONSTRAINT post_likes_pkey PRIMARY KEY (user_id, post_id)
);

-- Deleting a post deletes its likes: this index makes that fast.
CREATE INDEX post_likes_post_idx ON post_likes (post_id);

-- Who saved (bookmarked) which post. Private: only the owner ever sees their saves.
CREATE TABLE post_saves (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT post_saves_pkey PRIMARY KEY (user_id, post_id)
);

CREATE INDEX post_saves_post_idx ON post_saves (post_id);

-- migrate:down

DROP TABLE post_saves;
DROP TABLE post_likes;
