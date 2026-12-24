-- migrate:up

-- Single-use reset links. The link carries 32 random bytes; only their SHA-256 is
-- stored, so a database leak cannot be turned into working reset links. (A plain hash
-- is enough here because 256 random bits cannot be brute forced, unlike a 6-digit code.)
CREATE TABLE password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  -- Set when the token is consumed OR when a newer token replaces it.
  used_at timestamptz,
  requested_ip inet,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Lookup when the user opens the link.
CREATE UNIQUE INDEX password_reset_tokens_token_hash_key ON password_reset_tokens (token_hash);
-- "Invalidate this user's older tokens" when a new one is issued.
CREATE INDEX password_reset_tokens_user_id_idx ON password_reset_tokens (user_id);
-- Periodic cleanup.
CREATE INDEX password_reset_tokens_expires_at_idx ON password_reset_tokens (expires_at);

-- migrate:down

DROP TABLE password_reset_tokens;
