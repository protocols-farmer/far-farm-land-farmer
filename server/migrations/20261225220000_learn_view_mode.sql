-- migrate:up

-- Learn: persist user's preferred library layout mode (grid vs bookshelf) in Postgres.

ALTER TABLE learn_ai_settings
  ADD COLUMN library_view_mode text NOT NULL DEFAULT 'grid',
  ADD CONSTRAINT learn_ai_settings_library_view_mode_valid CHECK (
    library_view_mode IN ('grid', 'bookshelf')
  );

-- migrate:down

ALTER TABLE learn_ai_settings
  DROP CONSTRAINT IF EXISTS learn_ai_settings_library_view_mode_valid,
  DROP COLUMN IF EXISTS library_view_mode;
