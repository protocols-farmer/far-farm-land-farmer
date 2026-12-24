-- migrate:up

-- Calls are messages of their own kind in the conversation (not system lines), so the
-- Chats list shows them and a missed call counts as unread. The sender is the caller;
-- content keeps a plain line ("Video call · 3:12") for search and older readers.
ALTER TABLE chat_messages DROP CONSTRAINT chat_messages_type_valid;
ALTER TABLE chat_messages ADD CONSTRAINT chat_messages_type_valid
  CHECK (type IN ('TEXT', 'SYSTEM', 'POLL', 'JOIN', 'CALL'));
ALTER TABLE chat_messages ADD COLUMN call_kind text;
ALTER TABLE chat_messages ADD COLUMN call_outcome text;
ALTER TABLE chat_messages ADD COLUMN call_length_seconds integer;
ALTER TABLE chat_messages ADD CONSTRAINT chat_messages_call_valid CHECK (
  (type = 'CALL'
    AND call_kind IN ('audio', 'video')
    AND call_outcome IN ('completed', 'missed', 'declined')
    AND call_length_seconds >= 0)
  OR (type <> 'CALL' AND call_kind IS NULL AND call_outcome IS NULL AND call_length_seconds IS NULL)
);

-- Calls already recorded as system lines become call messages.
UPDATE chat_messages SET type = 'CALL', call_kind = 'audio', call_outcome = 'missed', call_length_seconds = 0
 WHERE type = 'SYSTEM' AND content = 'Missed voice call';
UPDATE chat_messages SET type = 'CALL', call_kind = 'video', call_outcome = 'missed', call_length_seconds = 0
 WHERE type = 'SYSTEM' AND content = 'Missed video call';
UPDATE chat_messages SET type = 'CALL', call_kind = 'audio', call_outcome = 'declined', call_length_seconds = 0
 WHERE type = 'SYSTEM' AND content = 'Voice call declined';
UPDATE chat_messages SET type = 'CALL', call_kind = 'video', call_outcome = 'declined', call_length_seconds = 0
 WHERE type = 'SYSTEM' AND content = 'Video call declined';

-- migrate:down

UPDATE chat_messages SET type = 'SYSTEM' WHERE type = 'CALL';
ALTER TABLE chat_messages DROP CONSTRAINT chat_messages_call_valid;
ALTER TABLE chat_messages DROP COLUMN call_length_seconds;
ALTER TABLE chat_messages DROP COLUMN call_outcome;
ALTER TABLE chat_messages DROP COLUMN call_kind;
ALTER TABLE chat_messages DROP CONSTRAINT chat_messages_type_valid;
ALTER TABLE chat_messages ADD CONSTRAINT chat_messages_type_valid
  CHECK (type IN ('TEXT', 'SYSTEM', 'POLL', 'JOIN'));
