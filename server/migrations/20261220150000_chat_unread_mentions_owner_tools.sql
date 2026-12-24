-- migrate:up

-- Unread counts (private: nobody else sees them, they are not read receipts).
--   last_read_at        where this person stopped reading the room. Messages from
--                       others after it are "new": counted in direct messages, a quiet
--                       dot in rooms, and the "N new messages" line.
--   alerts_muted_until  muted: no number and no mention badge, only the dot.
--                       'infinity' = until they unmute; NULL = not muted.
ALTER TABLE chat_members
  ADD COLUMN last_read_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN alerts_muted_until timestamptz;

-- @everyone (room owner and moderators only), decided when the message is sent.
ALTER TABLE chat_messages
  ADD COLUMN mentions_everyone boolean NOT NULL DEFAULT false;

-- Who a message is for: @username mentions and the author of the message replied to.
-- Rooms count these (not every message) on the mention badge.
CREATE TABLE chat_mentions (
  message_id uuid NOT NULL REFERENCES chat_messages (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

-- "My mentions in this room since I last read it".
CREATE INDEX chat_mentions_user_room_idx ON chat_mentions (user_id, room_id, created_at);

-- @everyone since I last read the room.
CREATE INDEX chat_messages_everyone_idx ON chat_messages (room_id, created_at) WHERE mentions_everyone;

-- When an owner's account is deleted for good, the room passes to its longest-standing
-- red moderator (all three permissions). With none, it stays without an owner.
CREATE FUNCTION chat_rooms_pass_ownership() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE chat_rooms r
     SET owner_id = (
       SELECT cm.user_id
         FROM chat_members cm
        WHERE cm.room_id = r.id
          AND cm.user_id <> OLD.id
          AND cm.permissions @> ARRAY['TIMEOUT', 'KICK', 'BAN']::text[]
        ORDER BY cm.joined_at, cm.user_id
        LIMIT 1
     )
   WHERE r.owner_id = OLD.id;
  RETURN OLD;
END;
$$;

CREATE TRIGGER users_pass_chat_ownership
  BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION chat_rooms_pass_ownership();

-- Owner tools: editing the room and handing it to someone else are logged too.
ALTER TABLE chat_activity DROP CONSTRAINT chat_activity_kind_valid;
ALTER TABLE chat_activity ADD CONSTRAINT chat_activity_kind_valid CHECK (kind IN (
  'JOIN', 'LEAVE', 'KICK', 'BAN', 'UNBAN', 'TIMEOUT', 'UNTIMEOUT', 'PERMISSIONS',
  'MESSAGE_DELETED', 'REPORT_HANDLED', 'REPORT_DISMISSED', 'SLOW_MODE',
  'ROOM_EDITED', 'OWNERSHIP_TRANSFERRED'
));

-- migrate:down

DELETE FROM chat_activity WHERE kind IN ('ROOM_EDITED', 'OWNERSHIP_TRANSFERRED');
ALTER TABLE chat_activity DROP CONSTRAINT chat_activity_kind_valid;
ALTER TABLE chat_activity ADD CONSTRAINT chat_activity_kind_valid CHECK (kind IN (
  'JOIN', 'LEAVE', 'KICK', 'BAN', 'UNBAN', 'TIMEOUT', 'UNTIMEOUT', 'PERMISSIONS',
  'MESSAGE_DELETED', 'REPORT_HANDLED', 'REPORT_DISMISSED', 'SLOW_MODE'
));

DROP TRIGGER users_pass_chat_ownership ON users;
DROP FUNCTION chat_rooms_pass_ownership();
DROP INDEX chat_messages_everyone_idx;
DROP TABLE chat_mentions;

ALTER TABLE chat_messages DROP COLUMN mentions_everyone;

ALTER TABLE chat_members
  DROP COLUMN alerts_muted_until,
  DROP COLUMN last_read_at;
