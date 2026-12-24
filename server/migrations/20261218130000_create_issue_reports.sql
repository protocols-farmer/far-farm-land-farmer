-- migrate:up

-- Bug and security (vulnerability) reports sent by members from /report-issue, and
-- sorted by admins in /admin/issue-reports.
--
-- The reporter's account can be deleted later: the report stays (reporter_id SET NULL),
-- because a bug or a security hole doesn't go away with the person who found it.
CREATE TABLE issue_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  reporter_id uuid REFERENCES users (id) ON DELETE SET NULL,
  type text NOT NULL,
  -- The reporter's estimate first; admins correct it while sorting.
  severity text NOT NULL,
  -- open = new; triaged = confirmed and planned; fixed / dismissed = handled.
  status text NOT NULL DEFAULT 'open',
  title text NOT NULL,
  description text NOT NULL,
  reproduction_steps text,
  -- The reporter's browser, from the request (helps reproduce bugs).
  user_agent text,
  -- Internal: only admins see them.
  admin_notes text,
  -- The admin's answer to the reporter, given when it is marked fixed or dismissed:
  -- shown on the reporter's report and sent in the email.
  reporter_reply text,
  -- Who marked it fixed or dismissed, and when. Reopening clears both.
  handled_by uuid REFERENCES users (id) ON DELETE SET NULL,
  handled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT issue_reports_type_valid CHECK (type IN ('bug', 'vulnerability')),
  CONSTRAINT issue_reports_severity_valid CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  CONSTRAINT issue_reports_status_valid CHECK (status IN ('open', 'triaged', 'fixed', 'dismissed')),
  CONSTRAINT issue_reports_title_length CHECK (char_length(title) BETWEEN 5 AND 150),
  CONSTRAINT issue_reports_description_length CHECK (char_length(description) BETWEEN 20 AND 5000),
  CONSTRAINT issue_reports_steps_length CHECK (
    reproduction_steps IS NULL OR char_length(reproduction_steps) BETWEEN 10 AND 5000
  ),
  CONSTRAINT issue_reports_user_agent_length CHECK (user_agent IS NULL OR char_length(user_agent) <= 500),
  CONSTRAINT issue_reports_notes_length CHECK (admin_notes IS NULL OR char_length(admin_notes) BETWEEN 1 AND 5000),
  CONSTRAINT issue_reports_reply_length CHECK (reporter_reply IS NULL OR char_length(reporter_reply) BETWEEN 1 AND 2000),
  CONSTRAINT issue_reports_handled CHECK (
    (status IN ('fixed', 'dismissed')) = (handled_at IS NOT NULL)
  )
);

-- The admin list: newest first, all or by status / type / severity.
CREATE INDEX issue_reports_created_idx ON issue_reports (created_at DESC, id DESC);
CREATE INDEX issue_reports_status_idx ON issue_reports (status, created_at DESC, id DESC);
-- "My reports".
CREATE INDEX issue_reports_reporter_idx ON issue_reports (reporter_id, created_at DESC, id DESC);

-- Up to 5 files per report, in the order they were sent.
--   image -> a PRIVATE Cloudinary image (image_public_id): never public, admins open it
--            through a link that expires.
--   text  -> a .txt / .log / .json file kept here (text_content), served only to admins,
--            always as a download.
CREATE TABLE issue_report_attachments (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  report_id uuid NOT NULL REFERENCES issue_reports (id) ON DELETE CASCADE,
  position smallint NOT NULL,
  kind text NOT NULL,
  file_name text NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL,
  image_public_id text,
  text_content text,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT issue_report_attachments_position_valid CHECK (position BETWEEN 0 AND 4),
  CONSTRAINT issue_report_attachments_position_unique UNIQUE (report_id, position),
  CONSTRAINT issue_report_attachments_kind_valid CHECK (kind IN ('image', 'text')),
  CONSTRAINT issue_report_attachments_file_name_length CHECK (char_length(file_name) BETWEEN 1 AND 200),
  CONSTRAINT issue_report_attachments_size_valid CHECK (size_bytes > 0),
  CONSTRAINT issue_report_attachments_storage CHECK (
    (kind = 'image' AND image_public_id IS NOT NULL AND text_content IS NULL)
    OR (kind = 'text' AND text_content IS NOT NULL AND image_public_id IS NULL)
  )
);

-- Admins' changes to issue reports go in the moderation log.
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
      'site.settings_update',
      'issue.update', 'issue.delete'
    )
  );
ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_target_type_valid;
ALTER TABLE moderation_actions
  ADD CONSTRAINT moderation_actions_target_type_valid CHECK (
    target_type IN ('user', 'post', 'comment', 'opportunity', 'update', 'site', 'issue')
  );

-- migrate:down

DELETE FROM moderation_actions WHERE action IN ('issue.update', 'issue.delete');
ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_target_type_valid;
ALTER TABLE moderation_actions
  ADD CONSTRAINT moderation_actions_target_type_valid CHECK (
    target_type IN ('user', 'post', 'comment', 'opportunity', 'update', 'site')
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
      'appeal.approve', 'appeal.reject',
      'site.settings_update'
    )
  );

DROP TABLE issue_report_attachments;
DROP TABLE issue_reports;
