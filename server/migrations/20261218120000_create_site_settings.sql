-- migrate:up

-- Site-wide switches an admin changes from the admin Settings page:
--   maintenance    -> the site is read-only for everyone except admins, with a banner.
--   registrations  -> new accounts (email and Google/GitHub) can be created or not.
--   announcement   -> one banner shown to everyone, until taken down or until ends_at.
--
-- Exactly ONE row: "singleton" is always true and unique, so a second row can't exist.
-- The row has a real id so the moderation log can point at it like at anything else.
CREATE TABLE site_settings (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  singleton boolean NOT NULL DEFAULT true,

  maintenance_enabled boolean NOT NULL DEFAULT false,
  -- Shown in the maintenance banner. NULL = the standard text.
  maintenance_message text,
  -- When maintenance was last switched on (NULL while it is off).
  maintenance_started_at timestamptz,

  registrations_open boolean NOT NULL DEFAULT true,
  -- Shown on the sign-up page while registrations are closed. NULL = the standard text.
  registrations_closed_message text,

  -- NULL message = no announcement.
  announcement_message text,
  announcement_tone text NOT NULL DEFAULT 'info',
  -- An optional "Learn more" style link: both or neither.
  announcement_link_url text,
  announcement_link_label text,
  -- When it was put up (or last rewritten). Browsers remember a dismissed banner by
  -- this time, so a new announcement shows again to people who closed the old one.
  announcement_published_at timestamptz,
  -- NULL = until taken down.
  announcement_ends_at timestamptz,

  updated_by uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT site_settings_singleton CHECK (singleton),
  CONSTRAINT site_settings_singleton_unique UNIQUE (singleton),
  CONSTRAINT site_settings_maintenance_message_length CHECK (
    maintenance_message IS NULL OR char_length(maintenance_message) BETWEEN 1 AND 300
  ),
  CONSTRAINT site_settings_maintenance_started CHECK (
    maintenance_enabled = (maintenance_started_at IS NOT NULL)
  ),
  CONSTRAINT site_settings_registrations_message_length CHECK (
    registrations_closed_message IS NULL OR char_length(registrations_closed_message) BETWEEN 1 AND 300
  ),
  CONSTRAINT site_settings_announcement_message_length CHECK (
    announcement_message IS NULL OR char_length(announcement_message) BETWEEN 1 AND 500
  ),
  CONSTRAINT site_settings_announcement_tone_valid CHECK (
    announcement_tone IN ('info', 'success', 'warning')
  ),
  CONSTRAINT site_settings_announcement_link_pair CHECK (
    (announcement_link_url IS NULL) = (announcement_link_label IS NULL)
  ),
  CONSTRAINT site_settings_announcement_link_url_valid CHECK (
    announcement_link_url IS NULL
    OR (char_length(announcement_link_url) <= 500 AND announcement_link_url LIKE 'https://%')
  ),
  CONSTRAINT site_settings_announcement_link_label_length CHECK (
    announcement_link_label IS NULL OR char_length(announcement_link_label) BETWEEN 1 AND 40
  ),
  -- Link, dates and published time only exist with a message.
  CONSTRAINT site_settings_announcement_parts CHECK (
    announcement_message IS NOT NULL
    OR (announcement_link_url IS NULL AND announcement_published_at IS NULL AND announcement_ends_at IS NULL)
  ),
  CONSTRAINT site_settings_announcement_published CHECK (
    announcement_message IS NULL OR announcement_published_at IS NOT NULL
  )
);

INSERT INTO site_settings DEFAULT VALUES;

-- Changes to the settings go in the moderation log, like every other admin action.
ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_action_valid;
ALTER TABLE moderation_actions
  ADD CONSTRAINT moderation_actions_action_valid CHECK (
    action IN (
      'user.suspend', 'user.ban', 'user.unban', 'user.role_change', 'user.logout_all',
      'post.remove', 'post.restore', 'post.delete',
      'comment.remove', 'comment.restore', 'comment.delete',
      'opportunity.remove', 'opportunity.restore', 'opportunity.delete',
      'opportunity.approve', 'opportunity.reject', 'opportunity.report_resolve',
      'update.remove', 'update.restore', 'update.delete',
      'report.dismiss', 'report.resolve',
      'appeal.approve', 'appeal.reject',
      'site.settings_update'
    )
  );
ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_target_type_valid;
ALTER TABLE moderation_actions
  ADD CONSTRAINT moderation_actions_target_type_valid CHECK (
    target_type IN ('user', 'post', 'comment', 'opportunity', 'update', 'site')
  );

-- migrate:down

DELETE FROM moderation_actions WHERE action = 'site.settings_update';
ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_target_type_valid;
ALTER TABLE moderation_actions
  ADD CONSTRAINT moderation_actions_target_type_valid CHECK (
    target_type IN ('user', 'post', 'comment', 'opportunity', 'update')
  );
ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_action_valid;
ALTER TABLE moderation_actions
  ADD CONSTRAINT moderation_actions_action_valid CHECK (
    action IN (
      'user.suspend', 'user.ban', 'user.unban', 'user.role_change', 'user.logout_all',
      'post.remove', 'post.restore', 'post.delete',
      'comment.remove', 'comment.restore', 'comment.delete',
      'opportunity.remove', 'opportunity.restore', 'opportunity.delete',
      'opportunity.approve', 'opportunity.reject', 'opportunity.report_resolve',
      'update.remove', 'update.restore', 'update.delete',
      'report.dismiss', 'report.resolve',
      'appeal.approve', 'appeal.reject'
    )
  );

DROP TABLE site_settings;
