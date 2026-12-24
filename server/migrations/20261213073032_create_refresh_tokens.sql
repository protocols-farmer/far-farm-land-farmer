-- migrate:up

-- Opaque refresh tokens, stored as SHA-256 hashes.
-- family_id = one login session. Every refresh rotates the token: the old row is
-- revoked ('rotated') and points at its replacement; the new row keeps the family_id.
-- If a revoked token is presented again (outside a short grace window), it was stolen
-- or replayed, and the whole family is revoked ('reuse_detected').
CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash text NOT NULL,
  -- Sliding expiry of this one token (REFRESH_TOKEN_TTL_DAYS).
  expires_at timestamptz NOT NULL,
  -- Hard end of the whole session, copied to each rotated token (REFRESH_SESSION_MAX_DAYS).
  family_expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_reason text,
  replaced_by_id uuid REFERENCES refresh_tokens (id) ON DELETE SET NULL,
  created_ip inet,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT refresh_tokens_revoked_reason_valid CHECK (
    revoked_reason IN (
      'rotated', 'logout', 'logout_all', 'reuse_detected',
      'password_reset', 'password_changed', 'banned', 'account_linked'
    )
  ),
  CONSTRAINT refresh_tokens_revoked_fields_together CHECK (
    (revoked_at IS NULL) = (revoked_reason IS NULL)
  ),
  CONSTRAINT refresh_tokens_user_agent_length CHECK (
    user_agent IS NULL OR char_length(user_agent) <= 512
  )
);

-- Lookup on every refresh.
CREATE UNIQUE INDEX refresh_tokens_token_hash_key ON refresh_tokens (token_hash);
-- Revoke a whole family (logout, reuse detection).
CREATE INDEX refresh_tokens_family_id_idx ON refresh_tokens (family_id);
-- Revoke all live tokens of a user (logout-all, password reset, ban). Partial, so it
-- only holds live rows and stays small.
CREATE INDEX refresh_tokens_user_id_live_idx ON refresh_tokens (user_id) WHERE revoked_at IS NULL;
-- Periodic cleanup.
CREATE INDEX refresh_tokens_expires_at_idx ON refresh_tokens (expires_at);

-- migrate:down

DROP TABLE refresh_tokens;
