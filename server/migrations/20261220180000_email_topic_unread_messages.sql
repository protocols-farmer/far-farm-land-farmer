-- migrate:up

-- A new activity email topic: unread direct messages and room mentions, in the daily
-- activity email (only what is still unread, never from muted chats). On by default
-- like the other activity topics (a missing row = the default).
ALTER TABLE email_subscriptions DROP CONSTRAINT email_subscriptions_topic_valid;
ALTER TABLE email_subscriptions ADD CONSTRAINT email_subscriptions_topic_valid CHECK (topic IN (
  'news_and_offers',
  'platform_updates',
  'opportunity_digest',
  'activity_followers',
  'activity_post_likes',
  'activity_post_comments',
  'activity_post_saves',
  'activity_comment_replies',
  'activity_comment_likes',
  'activity_mentions',
  'activity_unread_messages'
));

-- migrate:down

DELETE FROM email_subscriptions WHERE topic = 'activity_unread_messages';
ALTER TABLE email_subscriptions DROP CONSTRAINT email_subscriptions_topic_valid;
ALTER TABLE email_subscriptions ADD CONSTRAINT email_subscriptions_topic_valid CHECK (topic IN (
  'news_and_offers',
  'platform_updates',
  'opportunity_digest',
  'activity_followers',
  'activity_post_likes',
  'activity_post_comments',
  'activity_post_saves',
  'activity_comment_replies',
  'activity_comment_likes',
  'activity_mentions'
));
