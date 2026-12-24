-- migrate:up

-- Learn, phase 3: classes. Any verified member can create a class. Every class gets
-- its own private shelf (owner writes, participants read) and its own private chat
-- room inside Chat (membership stays in sync with the class). People join by an
-- in-app invite or a secret join link (instant or approval-gated by the owner).

CREATE TABLE learn_classes (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  -- Secret join link: 24 random bytes, base64url (32 chars). NULL = link turned off.
  join_token text,
  join_link_requires_approval boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_classes_name_length CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT learn_classes_description_length CHECK (char_length(description) <= 500),
  CONSTRAINT learn_classes_join_token_format CHECK (join_token IS NULL OR join_token ~ '^[A-Za-z0-9_-]{32}$')
);
CREATE UNIQUE INDEX learn_classes_join_token_idx ON learn_classes (join_token) WHERE join_token IS NOT NULL;
CREATE INDEX learn_classes_owner_idx ON learn_classes (owner_id, created_at DESC);

CREATE TRIGGER learn_classes_set_updated_at
  BEFORE UPDATE ON learn_classes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE learn_class_members (
  class_id uuid NOT NULL REFERENCES learn_classes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'participant',
  joined_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (class_id, user_id),
  CONSTRAINT learn_class_members_role_valid CHECK (role IN ('owner', 'participant'))
);
CREATE INDEX learn_class_members_user_idx ON learn_class_members (user_id, joined_at DESC);
CREATE UNIQUE INDEX learn_class_members_one_owner_idx ON learn_class_members (class_id) WHERE role = 'owner';

-- In-app invites sent by the owner (kind = 'invite') and approval-gated link
-- requests submitted by a member (kind = 'request'). At most one pending row per
-- (class_id, user_id); declined rows stay for history while allowing future retries.
CREATE TABLE learn_class_invites (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  class_id uuid NOT NULL REFERENCES learn_classes(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_by uuid REFERENCES users(id) ON DELETE SET NULL,
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,

  CONSTRAINT learn_class_invites_kind_valid CHECK (kind IN ('invite', 'request')),
  CONSTRAINT learn_class_invites_status_valid CHECK (status IN ('pending', 'accepted', 'declined')),
  CONSTRAINT learn_class_invites_responded_valid CHECK ((status = 'pending') = (responded_at IS NULL))
);
CREATE UNIQUE INDEX learn_class_invites_one_pending_idx
  ON learn_class_invites (class_id, user_id) WHERE status = 'pending';
CREATE INDEX learn_class_invites_user_idx ON learn_class_invites (user_id, status, created_at DESC);
CREATE INDEX learn_class_invites_class_idx ON learn_class_invites (class_id, status, created_at DESC);

-- Class shelves: one shelf per class (class_id IS NOT NULL), separate from personal
-- shelves (class_id IS NULL) so class names never collide with personal shelf names.
ALTER TABLE learn_shelves
  ADD COLUMN class_id uuid REFERENCES learn_classes(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX learn_shelves_class_idx ON learn_shelves (class_id) WHERE class_id IS NOT NULL;

DROP INDEX learn_shelves_owner_name_idx;
CREATE UNIQUE INDEX learn_shelves_owner_name_idx
  ON learn_shelves (owner_id, lower(name)) WHERE class_id IS NULL;

ALTER TABLE learn_shelves DROP CONSTRAINT learn_shelves_name_length;
ALTER TABLE learn_shelves ADD CONSTRAINT learn_shelves_name_length CHECK (
  (class_id IS NULL AND char_length(name) BETWEEN 1 AND 60)
  OR (class_id IS NOT NULL AND char_length(name) BETWEEN 1 AND 80)
);

-- Shared Cloudinary blobs when an owner copies a personal document into a class:
-- only trash a file_public_id once no learn_documents row still references it.
CREATE INDEX learn_documents_file_public_id_idx
  ON learn_documents (file_public_id) WHERE file_public_id IS NOT NULL;

CREATE OR REPLACE FUNCTION learn_documents_trash_file() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.file_public_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM learn_documents WHERE file_public_id = OLD.file_public_id) THEN
      INSERT INTO learn_file_trash (public_id) VALUES (OLD.file_public_id) ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN OLD;
END;
$$;

-- Private rooms in Chat: hidden from the public lobby and visible only to their
-- members. Class chat rooms are private rooms linked 1-to-1 to a class.
ALTER TABLE chat_rooms
  ADD COLUMN is_private boolean NOT NULL DEFAULT false,
  ADD COLUMN learn_class_id uuid REFERENCES learn_classes(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX chat_rooms_learn_class_idx
  ON chat_rooms (learn_class_id) WHERE learn_class_id IS NOT NULL;

ALTER TABLE chat_rooms ADD CONSTRAINT chat_rooms_class_is_private CHECK (
  learn_class_id IS NULL OR (is_private AND NOT is_direct_message)
);

ALTER TABLE chat_rooms DROP CONSTRAINT chat_rooms_name_length;
ALTER TABLE chat_rooms ADD CONSTRAINT chat_rooms_name_length CHECK (
  is_direct_message
  OR (is_private AND char_length(name) BETWEEN 1 AND 80)
  OR char_length(name) BETWEEN 3 AND 50
);

DROP INDEX chat_rooms_name_unique_idx;
CREATE UNIQUE INDEX chat_rooms_name_unique_idx
  ON chat_rooms (lower(name)) WHERE NOT is_direct_message AND NOT is_private;

DROP INDEX chat_rooms_lobby_idx;
CREATE INDEX chat_rooms_lobby_idx
  ON chat_rooms (created_at DESC, id DESC) WHERE NOT is_direct_message AND NOT is_private;

DROP INDEX chat_rooms_name_trgm_idx;
CREATE INDEX chat_rooms_name_trgm_idx
  ON chat_rooms USING gin (name gin_trgm_ops) WHERE NOT is_direct_message AND NOT is_private;

-- Bell notices for class invites and approval-gated join requests.
ALTER TABLE notifications DROP CONSTRAINT notifications_type_valid;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_valid CHECK (type IN (
  'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION',
  'COMMENT_LIKE', 'CONTENT_REMOVED', 'CONTENT_RESTORED', 'OPPORTUNITY_APPROVED',
  'OPPORTUNITY_REJECTED', 'ISSUE_REPORT_HANDLED',
  'LEARN_CLASS_INVITE', 'LEARN_CLASS_JOIN_REQUEST',
  'LEARN_CLASS_REQUEST_APPROVED', 'LEARN_CLASS_REQUEST_DECLINED'
));

-- migrate:down

DELETE FROM notifications WHERE type IN (
  'LEARN_CLASS_INVITE', 'LEARN_CLASS_JOIN_REQUEST',
  'LEARN_CLASS_REQUEST_APPROVED', 'LEARN_CLASS_REQUEST_DECLINED'
);
ALTER TABLE notifications DROP CONSTRAINT notifications_type_valid;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_valid CHECK (type IN (
  'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION',
  'COMMENT_LIKE', 'CONTENT_REMOVED', 'CONTENT_RESTORED', 'OPPORTUNITY_APPROVED',
  'OPPORTUNITY_REJECTED', 'ISSUE_REPORT_HANDLED'
));

DELETE FROM chat_rooms WHERE learn_class_id IS NOT NULL OR is_private;
DROP INDEX chat_rooms_name_trgm_idx;
CREATE INDEX chat_rooms_name_trgm_idx
  ON chat_rooms USING gin (name gin_trgm_ops) WHERE NOT is_direct_message;
DROP INDEX chat_rooms_lobby_idx;
CREATE INDEX chat_rooms_lobby_idx
  ON chat_rooms (created_at DESC, id DESC) WHERE NOT is_direct_message;
DROP INDEX chat_rooms_name_unique_idx;
CREATE UNIQUE INDEX chat_rooms_name_unique_idx
  ON chat_rooms (lower(name)) WHERE NOT is_direct_message;
ALTER TABLE chat_rooms DROP CONSTRAINT chat_rooms_name_length;
ALTER TABLE chat_rooms ADD CONSTRAINT chat_rooms_name_length CHECK (
  is_direct_message OR char_length(name) BETWEEN 3 AND 50
);
ALTER TABLE chat_rooms DROP CONSTRAINT chat_rooms_class_is_private;
DROP INDEX chat_rooms_learn_class_idx;
ALTER TABLE chat_rooms
  DROP COLUMN learn_class_id,
  DROP COLUMN is_private;

CREATE OR REPLACE FUNCTION learn_documents_trash_file() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.file_public_id IS NOT NULL THEN
    INSERT INTO learn_file_trash (public_id) VALUES (OLD.file_public_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;
DROP INDEX learn_documents_file_public_id_idx;

DELETE FROM learn_shelves WHERE class_id IS NOT NULL;
ALTER TABLE learn_shelves DROP CONSTRAINT learn_shelves_name_length;
ALTER TABLE learn_shelves ADD CONSTRAINT learn_shelves_name_length CHECK (char_length(name) BETWEEN 1 AND 60);
DROP INDEX learn_shelves_owner_name_idx;
CREATE UNIQUE INDEX learn_shelves_owner_name_idx ON learn_shelves (owner_id, lower(name));
DROP INDEX learn_shelves_class_idx;
ALTER TABLE learn_shelves DROP COLUMN class_id;

DROP TABLE learn_class_invites;
DROP TABLE learn_class_members;
DROP TABLE learn_classes;
