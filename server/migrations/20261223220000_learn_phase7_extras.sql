-- migrate:up

-- Learn, phase 7: shelf & book decoration + whole-app AI context mode.

ALTER TABLE learn_shelves
  ADD COLUMN wood_tone text NOT NULL DEFAULT 'walnut',
  ADD COLUMN decoration text NOT NULL DEFAULT 'none',
  ADD COLUMN position integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT learn_shelves_wood_tone_valid CHECK (
    wood_tone IN ('walnut', 'oak', 'mahogany', 'ebony')
  ),
  ADD CONSTRAINT learn_shelves_decoration_valid CHECK (
    decoration IN ('none', 'cobweb_spider', 'cobweb_left', 'perched_spider', 'ornate')
  ),
  ADD CONSTRAINT learn_shelves_position_valid CHECK (position >= 0);

ALTER TABLE learn_documents
  ADD COLUMN cover_style text NOT NULL DEFAULT 'realistic',
  ADD COLUMN cover_color text NOT NULL DEFAULT 'burgundy',
  ADD COLUMN shelf_order integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT learn_documents_cover_style_valid CHECK (
    cover_style IN ('realistic', 'minimal', 'artistic')
  ),
  ADD CONSTRAINT learn_documents_cover_color_valid CHECK (
    cover_color IN ('burgundy', 'forest', 'navy', 'amber', 'plum', 'slate', 'terracotta', 'espresso')
  ),
  ADD CONSTRAINT learn_documents_shelf_order_valid CHECK (shelf_order >= 0);

-- Assign sequential initial shelf_order per shelf for existing documents so ordering is deterministic.
WITH ranked AS (
  SELECT id, (row_number() OVER (PARTITION BY shelf_id ORDER BY created_at ASC, id ASC) - 1)::int AS ord
    FROM learn_documents
)
UPDATE learn_documents d
   SET shelf_order = ranked.ord
  FROM ranked
 WHERE d.id = ranked.id;

CREATE INDEX learn_documents_shelf_order_idx
  ON learn_documents (shelf_id, shelf_order ASC, updated_at DESC);

ALTER TABLE learn_ai_chats
  ADD COLUMN app_context boolean NOT NULL DEFAULT false;

-- migrate:down

ALTER TABLE learn_ai_chats
  DROP COLUMN IF EXISTS app_context;

DROP INDEX IF EXISTS learn_documents_shelf_order_idx;

ALTER TABLE learn_documents
  DROP CONSTRAINT IF EXISTS learn_documents_shelf_order_valid,
  DROP CONSTRAINT IF EXISTS learn_documents_cover_color_valid,
  DROP CONSTRAINT IF EXISTS learn_documents_cover_style_valid,
  DROP COLUMN IF EXISTS shelf_order,
  DROP COLUMN IF EXISTS cover_color,
  DROP COLUMN IF EXISTS cover_style;

ALTER TABLE learn_shelves
  DROP CONSTRAINT IF EXISTS learn_shelves_position_valid,
  DROP CONSTRAINT IF EXISTS learn_shelves_decoration_valid,
  DROP CONSTRAINT IF EXISTS learn_shelves_wood_tone_valid,
  DROP COLUMN IF EXISTS position,
  DROP COLUMN IF EXISTS decoration,
  DROP COLUMN IF EXISTS wood_tone;
