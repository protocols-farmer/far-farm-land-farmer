-- migrate:up

-- One row per external identity linked to a user.
-- We match on (provider, provider_user_id), never on email: an email address can change
-- hands at the provider, the provider's user id never does.
CREATE TABLE oauth_accounts (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_user_id text NOT NULL,
  -- The verified email the provider reported when linking. Kept for support / audit.
  provider_email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,

  CONSTRAINT oauth_accounts_provider_valid CHECK (provider IN ('google', 'github')),
  -- Sign-in lookup: "which user owns this Google account?"
  CONSTRAINT oauth_accounts_provider_user_key UNIQUE (provider, provider_user_id),
  -- One Google and one GitHub per user. Its index also serves "WHERE user_id = $1".
  CONSTRAINT oauth_accounts_user_provider_key UNIQUE (user_id, provider)
);

-- migrate:down

DROP TABLE oauth_accounts;
