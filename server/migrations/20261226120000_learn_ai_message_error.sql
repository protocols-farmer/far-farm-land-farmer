-- migrate:up
ALTER TABLE learn_ai_messages
  ADD COLUMN IF NOT EXISTS error_message text;

-- migrate:down
ALTER TABLE learn_ai_messages
  DROP COLUMN IF EXISTS error_message;
