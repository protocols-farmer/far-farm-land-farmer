-- migrate:up

-- Every counted share, with the platform it went to (for stats). The total is kept in
-- post_stats.shares_count. Logged-out visitors can share too (user_id NULL).
CREATE TABLE post_shares (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  post_id uuid NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  -- Keep the share (and the count) when the account is deleted.
  user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  platform text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT post_shares_platform_valid CHECK (
    platform IN (
      'TWITTER', 'FACEBOOK', 'LINKEDIN', 'EMAIL', 'WHATSAPP', 'REDDIT',
      'LINK_COPIED', 'INTERNAL_MESSAGE', 'OTHER'
    )
  )
);

CREATE INDEX post_shares_post_idx ON post_shares (post_id, created_at DESC);
CREATE INDEX post_shares_user_idx ON post_shares (user_id) WHERE user_id IS NOT NULL;

-- migrate:down

DROP TABLE post_shares;
