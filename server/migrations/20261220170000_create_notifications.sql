-- migrate:up

-- The bell: what happened to your posts, comments and account. Chat doesn't use it
-- (chat has its own unread counts).
--
-- Activity is grouped while unread: five likes on one post are ONE notification with
-- five people ("Jonas and 4 others liked your post"). group_key says what groups:
--   followers              NEW_FOLLOWER (everyone who followed you since you last looked)
--   post:<id>:<type>       POST_LIKE, POST_SAVE, POST_COMMENT
--   comment:<id>:<type>    COMMENT_REPLY (replies to that comment), COMMENT_LIKE
--   mention:<commentId>    COMMENT_MENTION (one per comment)
--   once:<uuid>            moderation notices: never grouped
-- Once read, a new event starts a new notification.
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  recipient_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type text NOT NULL,
  group_key text NOT NULL,
  -- What it's about. A deleted post or opportunity takes its notifications with it.
  post_id uuid REFERENCES posts (id) ON DELETE CASCADE,
  -- The latest comment of the group (to link to it); kept if the comment goes.
  comment_id uuid REFERENCES comments (id) ON DELETE SET NULL,
  opportunity_id uuid REFERENCES opportunities (id) ON DELETE CASCADE,
  -- Moderation notices: the text to show and where it leads.
  title text,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- The latest activity in the group: the list is sorted by it.
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_type_valid CHECK (type IN (
    'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION',
    'COMMENT_LIKE', 'CONTENT_REMOVED', 'CONTENT_RESTORED', 'OPPORTUNITY_APPROVED',
    'OPPORTUNITY_REJECTED', 'ISSUE_REPORT_HANDLED'
  )),
  CONSTRAINT notifications_title_length CHECK (title IS NULL OR char_length(title) <= 200),
  CONSTRAINT notifications_body_length CHECK (body IS NULL OR char_length(body) <= 1000),
  CONSTRAINT notifications_link_relative CHECK (link IS NULL OR link ~ '^/[^/]')
);

-- At most one unread notification per group: new events join it.
CREATE UNIQUE INDEX notifications_one_unread_group ON notifications (recipient_id, group_key) WHERE read_at IS NULL;
-- The list, newest activity first (keyset paging).
CREATE INDEX notifications_recipient_idx ON notifications (recipient_id, updated_at DESC, id DESC);
-- The bell's count.
CREATE INDEX notifications_unread_idx ON notifications (recipient_id) WHERE read_at IS NULL;
-- The 90-day cleanup.
CREATE INDEX notifications_cleanup_idx ON notifications (updated_at);

-- Who is behind a grouped notification. Taking the action back (unlike, unfollow,
-- unsave) removes the person; with nobody left, the unread notification goes.
CREATE TABLE notification_actors (
  notification_id uuid NOT NULL REFERENCES notifications (id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, actor_id)
);

CREATE INDEX notification_actors_actor_idx ON notification_actors (actor_id);

-- In-app switches (Settings, next to the email ones). A missing row = on. Moderation
-- notices can't be turned off.
CREATE TABLE notification_preferences (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type text NOT NULL,
  enabled boolean NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, type),
  CONSTRAINT notification_preferences_type_valid CHECK (type IN (
    'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION', 'COMMENT_LIKE'
  ))
);

-- migrate:down

DROP TABLE notification_preferences;
DROP TABLE notification_actors;
DROP TABLE notifications;
