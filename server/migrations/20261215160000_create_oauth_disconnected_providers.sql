-- migrate:up

-- Providers a user disconnected on purpose (Settings -> Connected accounts).
--
-- "Log in with Google/GitHub" normally connects the provider to an existing account
-- when the provider's verified email matches it. Without this table, a provider the
-- user just disconnected would be connected again by the next login with it, so
-- "Disconnect" would not mean anything. A row here turns that automatic matching off
-- for this user and provider. Pressing "Connect" in Settings removes the row.
CREATE TABLE oauth_disconnected_providers (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider text NOT NULL,
  disconnected_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT oauth_disconnected_providers_pkey PRIMARY KEY (user_id, provider),
  CONSTRAINT oauth_disconnected_providers_provider_valid CHECK (provider IN ('google', 'github'))
);

-- migrate:down

DROP TABLE oauth_disconnected_providers;
