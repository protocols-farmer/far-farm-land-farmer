-- migrate:up

-- Tags are shared by every post (and later opportunities). Always stored lowercase.
CREATE TABLE tags (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT tags_name_key UNIQUE (name),
  -- The same rule is enforced by zod in the app.
  CONSTRAINT tags_name_format CHECK (name ~ '^[a-z0-9-]{1,25}$')
);

-- Which post has which tags (1 to 10 per post, enforced by the app).
CREATE TABLE post_tags (
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES tags (id) ON DELETE CASCADE,

  -- Also serves "tags of post X".
  CONSTRAINT post_tags_pkey PRIMARY KEY (post_id, tag_id)
);

-- "Posts with tag X" (tag filter) and tag counts.
CREATE INDEX post_tags_tag_idx ON post_tags (tag_id, post_id);

-- migrate:down

DROP TABLE post_tags;
DROP TABLE tags;
