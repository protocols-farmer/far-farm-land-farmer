-- migrate:up

-- Voice messages: a recorded clip sent on its own, stored like any chat file. A set
-- duration marks the file as a voice message (the player shows it without loading the
-- clip). At most 5 minutes; a second of slack for rounding.
ALTER TABLE chat_attachments ADD COLUMN voice_duration_ms integer;
ALTER TABLE chat_attachments ADD CONSTRAINT chat_attachments_voice_duration_valid
  CHECK (voice_duration_ms IS NULL OR voice_duration_ms BETWEEN 1 AND 301000);

-- migrate:down

ALTER TABLE chat_attachments DROP CONSTRAINT chat_attachments_voice_duration_valid;
ALTER TABLE chat_attachments DROP COLUMN voice_duration_ms;
