-- migrate:up

-- Pictures placed INSIDE a post's rich text content (pasted or dropped into the
-- editor). They are uploaded to Cloudinary the moment they are pasted, before the post
-- is saved, so each upload is tracked here:
--   * post_id NULL     = uploaded, not (yet) part of any saved post. The app deletes
--                        these after a day (the writer pasted it and never saved).
--   * post_id = a post = the post's content uses it. When an edit removes it from the
--                        content, or the post is deleted, the app deletes the file.
CREATE TABLE post_content_images (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- SET NULL: images inside posts that outlive their author stay.
  uploader_id uuid REFERENCES users (id) ON DELETE SET NULL,
  -- CASCADE: the app reads the public_ids BEFORE deleting a post, then removes the files.
  post_id uuid REFERENCES posts (id) ON DELETE CASCADE,
  url text NOT NULL,
  public_id text NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT post_content_images_url_key UNIQUE (url),
  CONSTRAINT post_content_images_size_positive CHECK (width > 0 AND height > 0)
);

CREATE INDEX post_content_images_post_idx ON post_content_images (post_id);
-- Unclaimed uploads of one person, oldest first (claiming and the daily cleanup).
CREATE INDEX post_content_images_unclaimed_idx
  ON post_content_images (uploader_id, created_at)
  WHERE post_id IS NULL;

-- migrate:down

-- The files stay in Cloudinary (SQL can't reach it): clean them up by hand if needed.
DROP TABLE post_content_images;
