-- migrate:up

-- Email beyond the account emails: what each person chose to receive, the addresses we
-- must never email again, and the outbox every bulk or digest email goes through.
-- Account and moderation emails (verification code, password reset, suspended...)
-- stay outside all of this: they are always sent, straight away.

-- One row per person per topic they have ever touched. No row = the topic's default
-- (EMAIL_TOPIC_DEFAULTS in src/features/email/email.types.ts: marketing-like topics
-- off, activity about the person's own content on). changed_at and changed_via are the
-- consent record: when and how the choice was made.
CREATE TABLE email_subscriptions (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  topic text NOT NULL,
  subscribed boolean NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  changed_via text NOT NULL,

  CONSTRAINT email_subscriptions_pkey PRIMARY KEY (user_id, topic),
  CONSTRAINT email_subscriptions_topic_valid CHECK (topic IN (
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
  )),
  CONSTRAINT email_subscriptions_changed_via_valid CHECK (changed_via IN (
    'settings',          -- the Settings page
    'unsubscribe_page',  -- the link in an email, confirmed on our page
    'one_click',         -- the mail app's own Unsubscribe button (RFC 8058)
    'complaint',         -- the person marked one of our emails as spam
    'migration'          -- carried over from users.marketing_opt_in
  ))
);

-- "Who gets this topic?" when sending.
CREATE INDEX email_subscriptions_topic_idx ON email_subscriptions (topic, subscribed);

-- The existing "News and offers" choice moves here (only people who ever chose).
INSERT INTO email_subscriptions (user_id, topic, subscribed, changed_at, changed_via)
SELECT id, 'news_and_offers', marketing_opt_in, marketing_opt_in_changed_at, 'migration'
  FROM users
 WHERE marketing_opt_in_changed_at IS NOT NULL;

ALTER TABLE users
  DROP COLUMN marketing_opt_in,
  DROP COLUMN marketing_opt_in_changed_at;

-- Opportunity digest filters. Empty array = every type / every mode.
CREATE TABLE email_opportunity_filters (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  employment_types text[] NOT NULL DEFAULT '{}',
  work_modes text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- The same lists as opportunities.employment_type / work_mode.
  CONSTRAINT email_opportunity_filters_types_valid CHECK (
    employment_types <@ ARRAY['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP', 'SEASONAL', 'VOLUNTEER']::text[]
  ),
  CONSTRAINT email_opportunity_filters_modes_valid CHECK (
    work_modes <@ ARRAY['ON_SITE', 'HYBRID', 'REMOTE']::text[]
  )
);

CREATE TRIGGER email_opportunity_filters_set_updated_at
  BEFORE UPDATE ON email_opportunity_filters
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Addresses we must not send topic emails to again: the mailbox does not exist
-- (permanent bounce) or the person marked us as spam. Filled by the Resend webhook.
-- Stored lowercased. Account emails still go out (a password reset must work), but a
-- bounced address will simply bounce again.
CREATE TABLE email_suppressions (
  email text PRIMARY KEY,
  reason text NOT NULL,
  -- Resend's email id of the email that bounced or was complained about.
  provider_email_id text,
  details text,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT email_suppressions_email_lowercase CHECK (email = lower(email)),
  CONSTRAINT email_suppressions_reason_valid CHECK (reason IN ('bounced', 'complained'))
);

-- Every topic email (campaigns, update announcements, digests) is written here first and
-- sent by the background sender (email.outbox.ts). A crash between "written" and "sent"
-- never loses an email, and dedupe_key makes sure no one gets the same email twice.
CREATE TABLE email_outbox (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  kind text NOT NULL,
  topic text NOT NULL,
  -- Deleting the account before the email goes out drops it.
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  to_email text NOT NULL,
  subject text NOT NULL,
  html text NOT NULL,
  text text NOT NULL,
  -- e.g. "update:<update id>:<user id>" or "activity-digest:<user id>:<window end>".
  dedupe_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  -- When the sender took it. A row stuck in 'sending' (the process died) is retried
  -- later; Resend's idempotency key (the row id) stops a second delivery.
  locked_at timestamptz,
  -- Why it was not sent: unsubscribed, suppressed, not_verified, account_inactive.
  skip_reason text,
  last_error text,
  provider_message_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,

  CONSTRAINT email_outbox_dedupe_key_unique UNIQUE (dedupe_key),
  CONSTRAINT email_outbox_status_valid CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
  CONSTRAINT email_outbox_topic_valid CHECK (topic IN (
    'news_and_offers',
    'platform_updates',
    'opportunity_digest',
    'activity'
  )),
  CONSTRAINT email_outbox_skip_reason_valid CHECK (
    skip_reason IS NULL OR skip_reason IN ('unsubscribed', 'suppressed', 'not_verified', 'account_inactive')
  ),
  CONSTRAINT email_outbox_skipped_has_reason CHECK ((status = 'skipped') = (skip_reason IS NOT NULL)),
  CONSTRAINT email_outbox_sent_has_date CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);

-- What the sender picks next.
CREATE INDEX email_outbox_due_idx ON email_outbox (next_attempt_at) WHERE status = 'pending';
-- Stuck rows, and the cleanup of old finished ones.
CREATE INDEX email_outbox_sending_idx ON email_outbox (locked_at) WHERE status = 'sending';
CREATE INDEX email_outbox_finished_idx ON email_outbox (created_at) WHERE status IN ('sent', 'failed', 'skipped');
-- "How did the announcement of update X go?" (prefix of dedupe_key).
CREATE INDEX email_outbox_dedupe_prefix_idx ON email_outbox (dedupe_key text_pattern_ops);

-- Daily digests: each run covers (covered_until of the last run, now]. One row per digest.
CREATE TABLE email_digest_runs (
  digest text PRIMARY KEY,
  covered_until timestamptz NOT NULL,
  ran_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT email_digest_runs_digest_valid CHECK (digest IN ('opportunities', 'activity'))
);

-- migrate:down

DROP TABLE email_digest_runs;
DROP TABLE email_outbox;
DROP TABLE email_suppressions;
DROP TABLE email_opportunity_filters;

ALTER TABLE users
  ADD COLUMN marketing_opt_in boolean NOT NULL DEFAULT false,
  ADD COLUMN marketing_opt_in_changed_at timestamptz;

UPDATE users u
   SET marketing_opt_in = s.subscribed,
       marketing_opt_in_changed_at = s.changed_at
  FROM email_subscriptions s
 WHERE s.user_id = u.id
   AND s.topic = 'news_and_offers';

DROP TABLE email_subscriptions;
