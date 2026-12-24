-- migrate:up

-- A pending change of a user's email address. The user asked to move to new_email
-- (after confirming their password, or a recent login for Google/GitHub-only
-- accounts) and we sent a 6-digit code to new_email. users.email only changes when
-- that code is entered, which also proves the new address is theirs.
--
-- One pending change per user: asking again replaces it. The code itself is never
-- stored, only an HMAC of it bound to the user and the new address (same scheme as
-- email_verification_codes).
CREATE TABLE email_change_requests (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  new_email text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  -- The app validates the address fully; this only stops absurd values.
  CONSTRAINT email_change_requests_new_email_length CHECK (
    char_length(new_email) BETWEEN 3 AND 254
  )
);

-- For the cleanup job.
CREATE INDEX email_change_requests_expires_at_idx ON email_change_requests (expires_at);

-- migrate:down

DROP TABLE email_change_requests;
