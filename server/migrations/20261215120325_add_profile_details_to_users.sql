-- migrate:up

-- Optional profile details shown on the profile page. All NULL when empty, never ''.
-- The app enforces the exact visible limits (src/features/profile/profile.schema.ts);
-- these CHECKs are the last line of defence, like the ones in create_users.
ALTER TABLE users
  -- e.g. "Soil scientist". Up to 100 visible characters (app), 400 code points (here).
  ADD COLUMN title text,
  -- e.g. "Kigali, Rwanda". Same limits as title.
  ADD COLUMN location text,
  -- Stored in one canonical form by the app: https://github.com/<username>
  ADD COLUMN github_url text,
  -- Stored in one canonical form by the app: https://x.com/<handle>
  -- (links to twitter.com are accepted and rewritten to x.com).
  ADD COLUMN x_url text,
  -- Any https:// link, up to 2048 characters (the practical URL limit of browsers).
  ADD COLUMN website_url text,

  -- Trimmed, no double spaces, no control characters (this includes line breaks), no
  -- invisible or text-direction characters. Same rules as display_name.
  ADD CONSTRAINT users_title_clean CHECK (
    title IS NULL OR (
      char_length(title) BETWEEN 1 AND 400
      AND title = btrim(title)
      AND title !~ '  '
      AND title !~ '[[:cntrl:]]'
      AND title !~ '[\x01-\x1F\x7F-\x9F]'
      AND title !~ '[​‎‏‪-‮⁠-⁤⁦-⁩﻿­͏ᅟᅠㅤﾠ⠀]'
    )
  ),
  ADD CONSTRAINT users_location_clean CHECK (
    location IS NULL OR (
      char_length(location) BETWEEN 1 AND 400
      AND location = btrim(location)
      AND location !~ '  '
      AND location !~ '[[:cntrl:]]'
      AND location !~ '[\x01-\x1F\x7F-\x9F]'
      AND location !~ '[​‎‏‪-‮⁠-⁤⁦-⁩﻿­͏ᅟᅠㅤﾠ⠀]'
    )
  ),

  -- GitHub usernames: 1-39 letters, digits or single hyphens, no hyphen at either end.
  ADD CONSTRAINT users_github_url_format CHECK (
    github_url IS NULL OR (
      github_url ~ '^https://github\.com/[A-Za-z0-9]([A-Za-z0-9-]{0,37}[A-Za-z0-9])?$'
      AND github_url !~ '--'
    )
  ),
  -- X handles: 1-15 letters, digits or underscores.
  ADD CONSTRAINT users_x_url_format CHECK (
    x_url IS NULL OR x_url ~ '^https://x\.com/[A-Za-z0-9_]{1,15}$'
  ),
  -- https only (no javascript:, data:, http:), no spaces or control characters.
  ADD CONSTRAINT users_website_url_format CHECK (
    website_url IS NULL OR (
      char_length(website_url) BETWEEN 12 AND 2048
      AND website_url LIKE 'https://%'
      AND website_url !~ '[[:space:]]'
      AND website_url !~ '[[:cntrl:]]'
    )
  );

-- migrate:down

ALTER TABLE users
  DROP CONSTRAINT users_website_url_format,
  DROP CONSTRAINT users_x_url_format,
  DROP CONSTRAINT users_github_url_format,
  DROP CONSTRAINT users_location_clean,
  DROP CONSTRAINT users_title_clean,
  DROP COLUMN website_url,
  DROP COLUMN x_url,
  DROP COLUMN github_url,
  DROP COLUMN location,
  DROP COLUMN title;
