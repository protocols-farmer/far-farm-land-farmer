-- migrate:up

-- Chat: public rooms anyone can create and join, direct messages between friends,
-- reactions, replies, files, polls, room moderation (timeouts, kicks, bans), reports
-- handled by the room's own moderators, and an activity log for them.
--
-- Rules that live here (the API checks them too, with friendly messages):
--   - room names are unique, case ignored (direct message rooms have no real name);
--   - categories and slow mode values come from fixed lists (chat.types.ts);
--   - a member's permissions are a subset of TIMEOUT, KICK, BAN. Their role follows
--     from them (all three = red moderator, one or two = yellow, none = member), so
--     the role is never stored and can't disagree with the permissions.
--
-- When an account is deleted for good, its messages stay as "Deleted user"
-- (sender_id SET NULL), like posts and comments. Memberships, friendships, blocks,
-- reactions and votes go with the account.

CREATE TABLE chat_rooms (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- Public rooms: 3 to 50 characters. Direct message rooms: always 'dm' (the page
  -- shows the other person's name).
  name text NOT NULL,
  description text,
  category text NOT NULL DEFAULT 'general',
  -- Seconds a member waits between messages; 0 = off. Moderators are exempt.
  slow_mode_seconds integer NOT NULL DEFAULT 0,
  is_direct_message boolean NOT NULL DEFAULT false,
  -- Direct message rooms: "<smaller user id>:<larger user id>", so two friends have
  -- exactly one room. NULL for public rooms.
  dm_key text,
  -- The creator. NULL for direct messages, and after the creator's account is gone
  -- (red moderators still run the room).
  owner_id uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_rooms_name_length CHECK (
    is_direct_message OR char_length(name) BETWEEN 3 AND 50
  ),
  CONSTRAINT chat_rooms_description_length CHECK (
    description IS NULL OR char_length(description) BETWEEN 1 AND 200
  ),
  CONSTRAINT chat_rooms_category_valid CHECK (category IN (
    'general', 'help', 'web', 'mobile', 'backend', 'ai_data', 'games', 'design',
    'open_source', 'careers', 'show_and_tell', 'off_topic'
  )),
  CONSTRAINT chat_rooms_slow_mode_valid CHECK (slow_mode_seconds IN (0, 5, 10, 30, 60, 300)),
  CONSTRAINT chat_rooms_dm_key_only_for_dms CHECK (is_direct_message = (dm_key IS NOT NULL))
);

CREATE UNIQUE INDEX chat_rooms_name_unique_idx ON chat_rooms (lower(name)) WHERE NOT is_direct_message;
CREATE UNIQUE INDEX chat_rooms_dm_key_unique_idx ON chat_rooms (dm_key) WHERE dm_key IS NOT NULL;
-- The lobby: newest public rooms first (keyset paging on created_at, id).
CREATE INDEX chat_rooms_lobby_idx ON chat_rooms (created_at DESC, id DESC) WHERE NOT is_direct_message;
-- Lobby search on the name and description.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX chat_rooms_name_trgm_idx ON chat_rooms USING gin (name gin_trgm_ops) WHERE NOT is_direct_message;

CREATE TRIGGER chat_rooms_set_updated_at
  BEFORE UPDATE ON chat_rooms
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE chat_members (
  room_id uuid NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  permissions text[] NOT NULL DEFAULT '{}',
  -- The colour of their name in this room, picked when joining (#rgb or #rrggbb).
  text_color text NOT NULL DEFAULT '#10b981',
  message_count integer NOT NULL DEFAULT 0,
  -- Timed out until then (NULL or in the past = can write).
  muted_until timestamptz,
  -- For slow mode.
  last_message_at timestamptz,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id),
  CONSTRAINT chat_members_permissions_valid CHECK (permissions <@ ARRAY['TIMEOUT', 'KICK', 'BAN']::text[]),
  CONSTRAINT chat_members_text_color_valid CHECK (text_color ~ '^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$')
);

-- "My rooms" and "is this person in the room".
CREATE INDEX chat_members_user_idx ON chat_members (user_id, room_id);

CREATE TABLE chat_polls (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  room_id uuid NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  creator_id uuid REFERENCES users (id) ON DELETE SET NULL,
  question text NOT NULL,
  options text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_polls_question_length CHECK (char_length(question) BETWEEN 1 AND 200),
  CONSTRAINT chat_polls_option_count CHECK (cardinality(options) BETWEEN 2 AND 10)
);

CREATE TABLE chat_poll_votes (
  poll_id uuid NOT NULL REFERENCES chat_polls (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  option_index integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (poll_id, user_id),
  CONSTRAINT chat_poll_votes_option_index_valid CHECK (option_index BETWEEN 0 AND 9)
);

CREATE TABLE chat_messages (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  room_id uuid NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  -- NULL once the account is deleted for good: shown as "Deleted user".
  sender_id uuid REFERENCES users (id) ON DELETE SET NULL,
  -- TEXT: a normal message (text, files or both); SYSTEM: room events (moderation,
  -- slow mode, dice); POLL: a poll (poll_id); JOIN: the quiet "joined" line.
  type text NOT NULL DEFAULT 'TEXT',
  -- Emptied when the message is deleted.
  content text NOT NULL DEFAULT '',
  reply_to_id uuid REFERENCES chat_messages (id) ON DELETE SET NULL,
  poll_id uuid REFERENCES chat_polls (id) ON DELETE CASCADE,
  is_deleted boolean NOT NULL DEFAULT false,
  -- Set when the author edits it (the "(edited)" label).
  edited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_messages_type_valid CHECK (type IN ('TEXT', 'SYSTEM', 'POLL', 'JOIN')),
  CONSTRAINT chat_messages_content_length CHECK (char_length(content) <= 2000),
  CONSTRAINT chat_messages_poll_only_for_polls CHECK ((type = 'POLL') = (poll_id IS NOT NULL))
);

-- A room's history, newest first (keyset paging on created_at, id).
CREATE INDEX chat_messages_room_idx ON chat_messages (room_id, created_at DESC, id DESC);
-- Search inside a room.
CREATE INDEX chat_messages_content_trgm_idx ON chat_messages USING gin (content gin_trgm_ops)
  WHERE type = 'TEXT' AND NOT is_deleted;

CREATE TABLE chat_reactions (
  message_id uuid NOT NULL REFERENCES chat_messages (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  emoji text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, emoji),
  CONSTRAINT chat_reactions_emoji_length CHECK (char_length(emoji) BETWEEN 1 AND 32)
);

-- Files sent in chat, stored in Cloudinary. A file is uploaded first (message_id
-- NULL), then attached when the message is sent. Files never attached are removed
-- by the hourly cleanup after a day.
CREATE TABLE chat_attachments (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  room_id uuid NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  uploader_id uuid REFERENCES users (id) ON DELETE SET NULL,
  message_id uuid REFERENCES chat_messages (id) ON DELETE CASCADE,
  public_id text NOT NULL,
  -- image / video / raw: Cloudinary needs it to delete the file.
  resource_type text NOT NULL,
  url text NOT NULL,
  name text NOT NULL,
  size_bytes integer NOT NULL,
  mime_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_attachments_resource_type_valid CHECK (resource_type IN ('image', 'video', 'raw')),
  CONSTRAINT chat_attachments_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT chat_attachments_size_positive CHECK (size_bytes > 0)
);

CREATE INDEX chat_attachments_message_idx ON chat_attachments (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX chat_attachments_unsent_idx ON chat_attachments (created_at) WHERE message_id IS NULL;

-- Timeouts, kicks and bans. A kick is over the moment it happens (they can join
-- again); a ban lasts until removed; a timeout until expires_at or removed.
CREATE TABLE chat_sanctions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  room_id uuid NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  moderator_id uuid REFERENCES users (id) ON DELETE SET NULL,
  type text NOT NULL,
  reason text NOT NULL,
  expires_at timestamptz,
  -- Removed early (unban, untimeout), or the moment of a kick.
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_sanctions_type_valid CHECK (type IN ('TIMEOUT', 'KICK', 'BAN')),
  CONSTRAINT chat_sanctions_reason_length CHECK (char_length(reason) BETWEEN 1 AND 500),
  CONSTRAINT chat_sanctions_timeout_has_end CHECK ((type = 'TIMEOUT') = (expires_at IS NOT NULL))
);

-- "Is this person banned here?" and the panel's Active tab.
CREATE INDEX chat_sanctions_active_idx ON chat_sanctions (room_id, target_id, type) WHERE ended_at IS NULL;

-- Reports go to the room's own moderators (site admins don't see them).
CREATE TABLE chat_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  room_id uuid NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES chat_messages (id) ON DELETE CASCADE,
  reporter_id uuid REFERENCES users (id) ON DELETE SET NULL,
  offender_id uuid REFERENCES users (id) ON DELETE SET NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING',
  admin_notes text,
  reviewer_id uuid REFERENCES users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_reports_status_valid CHECK (status IN ('PENDING', 'REVIEWED', 'DISMISSED')),
  CONSTRAINT chat_reports_reason_length CHECK (char_length(reason) BETWEEN 10 AND 500),
  CONSTRAINT chat_reports_notes_length CHECK (admin_notes IS NULL OR char_length(admin_notes) BETWEEN 1 AND 500),
  CONSTRAINT chat_reports_one_per_reporter UNIQUE (message_id, reporter_id)
);

CREATE INDEX chat_reports_room_idx ON chat_reports (room_id, created_at DESC);

-- Everything that happens in a room, for its moderators. Kept 30 days for joins and
-- leaves, 90 days for the rest (removed by the hourly cleanup, chat.cleanup.ts).
CREATE TABLE chat_activity (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  room_id uuid NOT NULL REFERENCES chat_rooms (id) ON DELETE CASCADE,
  kind text NOT NULL,
  actor_id uuid REFERENCES users (id) ON DELETE SET NULL,
  target_id uuid REFERENCES users (id) ON DELETE SET NULL,
  -- The reason, a timeout's length, the new permissions, the slow mode...
  detail text,
  -- A message a moderator deleted, so deletions can be checked.
  message_text text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_activity_kind_valid CHECK (kind IN (
    'JOIN', 'LEAVE', 'KICK', 'BAN', 'UNBAN', 'TIMEOUT', 'UNTIMEOUT', 'PERMISSIONS',
    'MESSAGE_DELETED', 'REPORT_HANDLED', 'REPORT_DISMISSED', 'SLOW_MODE'
  ))
);

CREATE INDEX chat_activity_room_idx ON chat_activity (room_id, created_at DESC, id DESC);
CREATE INDEX chat_activity_cleanup_idx ON chat_activity (kind, created_at);

-- Friend requests and friendships. One row per pair: a refused or cancelled request
-- is deleted, so the person can ask again later.
CREATE TABLE friendships (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  requester_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  addressee_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'PENDING',
  created_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  CONSTRAINT friendships_status_valid CHECK (status IN ('PENDING', 'ACCEPTED')),
  CONSTRAINT friendships_not_self CHECK (requester_id <> addressee_id),
  CONSTRAINT friendships_accepted_has_time CHECK ((status = 'ACCEPTED') = (accepted_at IS NOT NULL))
);

CREATE UNIQUE INDEX friendships_pair_unique_idx ON friendships (
  LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id)
);
CREATE INDEX friendships_addressee_idx ON friendships (addressee_id, status);
CREATE INDEX friendships_requester_idx ON friendships (requester_id, status);

CREATE TABLE user_blocks (
  blocker_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT user_blocks_not_self CHECK (blocker_id <> blocked_id)
);

CREATE INDEX user_blocks_blocked_idx ON user_blocks (blocked_id);

-- migrate:down

DROP TABLE user_blocks;
DROP TABLE friendships;
DROP TABLE chat_activity;
DROP TABLE chat_reports;
DROP TABLE chat_sanctions;
DROP TABLE chat_attachments;
DROP TABLE chat_reactions;
DROP TABLE chat_messages;
DROP TABLE chat_poll_votes;
DROP TABLE chat_polls;
DROP TABLE chat_members;
DROP TABLE chat_rooms;
