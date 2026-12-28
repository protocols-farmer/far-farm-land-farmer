-- migrate:up
ALTER TABLE learn_ai_messages
  ADD COLUMN IF NOT EXISTS page_to integer;

ALTER TABLE learn_ai_messages
  DROP CONSTRAINT IF EXISTS learn_ai_messages_page_to_check;

ALTER TABLE learn_ai_messages
  ADD CONSTRAINT learn_ai_messages_page_to_check
  CHECK (page_to IS NULL OR (page_number IS NOT NULL AND page_to >= page_number));

-- migrate:down
ALTER TABLE learn_ai_messages
  DROP CONSTRAINT IF EXISTS learn_ai_messages_page_to_check;

ALTER TABLE learn_ai_messages
  DROP COLUMN IF EXISTS page_to;
