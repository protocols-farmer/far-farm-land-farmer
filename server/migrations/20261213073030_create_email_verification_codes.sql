-- migrate:up

-- At most one live 6-digit code per user (user_id is the primary key, a new code
-- replaces the old one). The code itself is never stored, only an HMAC-SHA256 of it
-- keyed with OTP_HMAC_SECRET: a plain SHA-256 of a 6-digit number is reversed instantly
-- by trying all 1,000,000 values. Wrong-attempt counts live in Redis.
CREATE TABLE email_verification_codes (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  -- The address the code was sent to. If the account's email changes, the code no
  -- longer matches and cannot verify the new address.
  sent_to_email text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- For the periodic cleanup of expired rows.
CREATE INDEX email_verification_codes_expires_at_idx ON email_verification_codes (expires_at);

-- migrate:down

DROP TABLE email_verification_codes;
