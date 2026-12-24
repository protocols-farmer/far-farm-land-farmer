-- migrate:up

-- Keeps updated_at correct on every UPDATE, whichever code path runs it.
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TABLE users (
  -- uuidv7 is time ordered: new rows land at the end of the primary key index
  -- instead of random pages, which keeps inserts fast as the table grows.
  id uuid PRIMARY KEY DEFAULT uuidv7(),

  -- Always stored lowercased (trimmed + lowercased by the app, enforced below).
  email text NOT NULL,
  -- NULL = not verified yet. A timestamp is more useful than a boolean for audits.
  email_verified_at timestamptz,

  -- Always lowercase: a-z, 0-9, "_" and ".", 3 to 20 characters (enforced below).
  username text NOT NULL,
  -- Free text (spaces, emoji, any script), required, not unique.
  display_name text NOT NULL,
  -- Optional; an empty bio is stored as NULL, never as ''.
  bio text,

  -- Profile picture and banner live in Cloudinary. We keep the public_id (needed to
  -- replace or delete the image) and the delivery URL (what the frontend shows).
  avatar_url text,
  avatar_public_id text,
  banner_url text,
  banner_public_id text,

  -- NULL for accounts created through Google or GitHub until they set a password.
  password_hash text,
  password_changed_at timestamptz,

  -- text + CHECK instead of a Postgres ENUM: adding a value later is one plain
  -- ALTER of the constraint, with no enum-in-transaction restrictions.
  role text NOT NULL DEFAULT 'user',

  -- status 'banned' + banned_until NULL = permanent ban.
  -- status 'banned' + banned_until in the past = ban has expired, treated as active.
  status text NOT NULL DEFAULT 'active',
  banned_until timestamptz,
  ban_reason text,
  banned_at timestamptz,

  -- Marketing emails are opt-in only (off by default). The timestamp records when
  -- the user last changed it, as evidence of consent.
  marketing_opt_in boolean NOT NULL DEFAULT false,
  marketing_opt_in_changed_at timestamptz,

  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- The same rules are enforced by zod in the app (src/features/auth/auth.schema.ts and
  -- src/features/profile/profile.schema.ts). These CHECKs are the last line of defence:
  -- a bug, a script or a manual UPDATE can never store a value the app would refuse.
  --
  -- Note on lengths: Postgres counts Unicode code points, not visible characters
  -- ("graphemes"). One emoji like a family or a flag is several code points. So the app
  -- enforces the exact visible limits (display name 50, bio 160) and the database
  -- enforces a hard code-point ceiling (200, 1000) that also stops "Zalgo" text,
  -- where one visible character carries hundreds of stacked accent marks.

  CONSTRAINT users_email_lowercase CHECK (email = lower(email)),
  CONSTRAINT users_email_length CHECK (char_length(email) BETWEEN 3 AND 254),
  CONSTRAINT users_email_format CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),

  -- 3-20 chars of a-z 0-9 _ . ; at least one letter; no dot at the start or end;
  -- no two dots in a row. Reserved names are checked by the app (the list changes
  -- more often than the schema should).
  CONSTRAINT users_username_format CHECK (
    username ~ '^[a-z0-9._]{3,20}$'
    AND username ~ '[a-z]'
    AND username !~ '^\.'
    AND username !~ '\.$'
    AND username !~ '\.\.'
  ),

  -- Trimmed, no double spaces, no control characters (C0 and C1, this includes line
  -- breaks; the explicit range does not depend on the database locale), no
  -- invisible or text-direction characters used to fake names
  -- (zero-width space, LRM/RLM, bidi overrides, word joiners, BOM, soft hyphen,
  -- combining grapheme joiner, Hangul fillers, braille blank).
  CONSTRAINT users_display_name_clean CHECK (
    char_length(display_name) BETWEEN 1 AND 200
    AND display_name = btrim(display_name)
    AND display_name !~ '  '
    AND display_name !~ '[[:cntrl:]]'
    AND display_name !~ '[\x01-\x1F\x7F-\x9F]'
    AND display_name !~ '[​‎‏‪-‮⁠-⁤⁦-⁩﻿­͏ᅟᅠㅤﾠ⠀]'
  ),

  -- NULL when empty; trimmed; at most 2 line breaks in a row; only \n line breaks
  -- (no \r); no control characters other than \n; same invisible characters as above.
  CONSTRAINT users_bio_clean CHECK (
    bio IS NULL OR (
      char_length(bio) BETWEEN 1 AND 1000
      AND bio = btrim(bio, E' \n\t')
      AND bio !~ '\n\n\n'
      AND bio !~ '[\x01-\x09\x0B-\x1F\x7F-\x9F]'
      AND bio !~ '[​‎‏‪-‮⁠-⁤⁦-⁩﻿­͏ᅟᅠㅤﾠ⠀]'
    )
  ),

  -- Only argon2id hashes are ever stored here, never a plain or differently hashed password.
  CONSTRAINT users_password_hash_argon2id CHECK (
    password_hash IS NULL OR password_hash LIKE '$argon2id$%'
  ),

  CONSTRAINT users_avatar_fields_together CHECK ((avatar_url IS NULL) = (avatar_public_id IS NULL)),
  CONSTRAINT users_banner_fields_together CHECK ((banner_url IS NULL) = (banner_public_id IS NULL)),
  CONSTRAINT users_avatar_url_https CHECK (avatar_url IS NULL OR avatar_url LIKE 'https://%'),
  CONSTRAINT users_banner_url_https CHECK (banner_url IS NULL OR banner_url LIKE 'https://%'),
  CONSTRAINT users_role_valid CHECK (
    role IN ('user', 'content_creator', 'developer_admin', 'developer_super_admin')
  ),
  CONSTRAINT users_status_valid CHECK (status IN ('active', 'banned')),
  CONSTRAINT users_ban_fields_only_when_banned CHECK (
    status = 'banned' OR (banned_until IS NULL AND ban_reason IS NULL AND banned_at IS NULL)
  )
);

-- Uniqueness AND the index used by every login / signup lookup. Both columns are
-- already lowercase, but the lower() expression index means a query written as
-- lower(email) = lower($1) still uses the index. Queries must use that form.
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));
CREATE UNIQUE INDEX users_username_lower_key ON users (lower(username));

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- migrate:down

DROP TABLE users;
DROP FUNCTION set_updated_at();
