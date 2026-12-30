-- migrate:up

-- 1. Owner-only 90-day audit log of class membership, invites, requests, kicks, bans, and join-link/class changes.
CREATE TABLE learn_class_history (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  class_id uuid NOT NULL REFERENCES learn_classes (id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users (id) ON DELETE SET NULL,
  target_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  action text NOT NULL,
  details text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT learn_class_history_action_valid CHECK (action IN (
    'class_created',
    'class_updated',
    'join_link_enabled',
    'join_link_disabled',
    'join_link_replaced',
    'join_link_approval_changed',
    'member_joined_link',
    'member_joined_invite',
    'member_left',
    'invite_sent',
    'invite_cancelled',
    'invite_declined',
    'join_request_submitted',
    'join_request_approved',
    'join_request_declined',
    'member_kicked',
    'member_banned',
    'member_unbanned'
  )),
  CONSTRAINT learn_class_history_details_length CHECK (char_length(details) <= 500)
);

CREATE INDEX learn_class_history_class_created_idx
  ON learn_class_history (class_id, created_at DESC, id DESC);
CREATE INDEX learn_class_history_cleanup_idx
  ON learn_class_history (created_at);

-- 2. Add complete Learn class membership & moderation notification types.
ALTER TABLE notifications DROP CONSTRAINT notifications_type_valid;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_valid CHECK (type IN (
  'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION',
  'COMMENT_LIKE', 'CONTENT_REMOVED', 'CONTENT_RESTORED', 'OPPORTUNITY_APPROVED',
  'OPPORTUNITY_REJECTED', 'ISSUE_REPORT_HANDLED',
  'LEARN_CLASS_INVITE', 'LEARN_CLASS_JOIN_REQUEST',
  'LEARN_CLASS_REQUEST_APPROVED', 'LEARN_CLASS_REQUEST_DECLINED',
  'LEARN_CLASS_MEMBER_JOINED', 'LEARN_CLASS_INVITE_DECLINED',
  'LEARN_CLASS_MEMBER_LEFT', 'LEARN_CLASS_MEMBER_KICKED',
  'LEARN_CLASS_MEMBER_BANNED', 'LEARN_CLASS_MEMBER_UNBANNED',
  'LEARN_HOMEWORK_PUBLISHED', 'LEARN_HOMEWORK_GRADED',
  'LEARN_HOMEWORK_APPEALED', 'LEARN_HOMEWORK_APPEAL_RESOLVED'
));

-- 3. Allow users to toggle every Learn class & homework bell notification in Settings (missing row = ON by default).
ALTER TABLE notification_preferences DROP CONSTRAINT notification_preferences_type_valid;
ALTER TABLE notification_preferences ADD CONSTRAINT notification_preferences_type_valid CHECK (type IN (
  'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION',
  'COMMENT_LIKE',
  'LEARN_CLASS_INVITE', 'LEARN_CLASS_JOIN_REQUEST',
  'LEARN_CLASS_REQUEST_APPROVED', 'LEARN_CLASS_REQUEST_DECLINED',
  'LEARN_CLASS_MEMBER_JOINED', 'LEARN_CLASS_INVITE_DECLINED',
  'LEARN_CLASS_MEMBER_LEFT', 'LEARN_CLASS_MEMBER_KICKED',
  'LEARN_CLASS_MEMBER_BANNED', 'LEARN_CLASS_MEMBER_UNBANNED',
  'LEARN_HOMEWORK_PUBLISHED', 'LEARN_HOMEWORK_GRADED',
  'LEARN_HOMEWORK_APPEALED', 'LEARN_HOMEWORK_APPEAL_RESOLVED'
));

-- migrate:down

DELETE FROM notification_preferences WHERE type LIKE 'LEARN_%';
ALTER TABLE notification_preferences DROP CONSTRAINT notification_preferences_type_valid;
ALTER TABLE notification_preferences ADD CONSTRAINT notification_preferences_type_valid CHECK (type IN (
  'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION', 'COMMENT_LIKE'
));

DELETE FROM notifications WHERE type IN (
  'LEARN_CLASS_MEMBER_JOINED', 'LEARN_CLASS_INVITE_DECLINED',
  'LEARN_CLASS_MEMBER_LEFT', 'LEARN_CLASS_MEMBER_KICKED',
  'LEARN_CLASS_MEMBER_BANNED', 'LEARN_CLASS_MEMBER_UNBANNED'
);
ALTER TABLE notifications DROP CONSTRAINT notifications_type_valid;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_valid CHECK (type IN (
  'NEW_FOLLOWER', 'POST_LIKE', 'POST_SAVE', 'POST_COMMENT', 'COMMENT_REPLY', 'COMMENT_MENTION',
  'COMMENT_LIKE', 'CONTENT_REMOVED', 'CONTENT_RESTORED', 'OPPORTUNITY_APPROVED',
  'OPPORTUNITY_REJECTED', 'ISSUE_REPORT_HANDLED',
  'LEARN_CLASS_INVITE', 'LEARN_CLASS_JOIN_REQUEST',
  'LEARN_CLASS_REQUEST_APPROVED', 'LEARN_CLASS_REQUEST_DECLINED',
  'LEARN_HOMEWORK_PUBLISHED', 'LEARN_HOMEWORK_GRADED',
  'LEARN_HOMEWORK_APPEALED', 'LEARN_HOMEWORK_APPEAL_RESOLVED'
));

DROP TABLE learn_class_history;
