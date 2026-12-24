-- migrate:up

-- The images of a post (1 to 5, enforced by the app), stored in Cloudinary. We keep
-- the public_id (needed to delete the file) and the delivery URL (what the frontend
-- shows).
CREATE TABLE post_images (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  url text NOT NULL,
  public_id text NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  -- 0 = cover image. Shown in this order.
  position smallint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT post_images_position_range CHECK (position BETWEEN 0 AND 4),
  CONSTRAINT post_images_size_positive CHECK (width > 0 AND height > 0),
  -- Checked at COMMIT, so an edit can reorder the images inside one transaction.
  -- Also serves "images of post X in order".
  CONSTRAINT post_images_post_position_key UNIQUE (post_id, position) DEFERRABLE INITIALLY DEFERRED
);

-- migrate:down

DROP TABLE post_images;
