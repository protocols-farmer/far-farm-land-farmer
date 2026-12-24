-- migrate:up

-- The member's colour theme, kept on the account so it follows them to every device:
--   light / dark   -> always that one;
--   system         -> follow the device's setting.
-- New accounts start on dark, the site's default for visitors (client layout.tsx), so
-- logging in never changes what the member was looking at.
-- Saved from the theme menu in the header (PUT /profile/theme).
ALTER TABLE users
  ADD COLUMN theme_preference text NOT NULL DEFAULT 'dark',
  ADD CONSTRAINT users_theme_preference_valid CHECK (theme_preference IN ('light', 'dark', 'system'));

-- migrate:down

ALTER TABLE users
  DROP CONSTRAINT users_theme_preference_valid,
  DROP COLUMN theme_preference;
