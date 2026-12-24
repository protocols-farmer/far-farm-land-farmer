-- migrate:up

-- Reports on posts, comments and member profiles (opportunities keep their own
-- opportunity_reports table; the admin queue shows both).
--
-- One column per kind of target, each with its own foreign key, so a report goes away
-- with what it is about (ON DELETE CASCADE). Exactly one of them is set, matching
-- target_type; target_id repeats it for grouping and lookups.
CREATE TABLE content_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  target_type text NOT NULL,
  post_id uuid REFERENCES posts (id) ON DELETE CASCADE,
  comment_id uuid REFERENCES comments (id) ON DELETE CASCADE,
  reported_user_id uuid REFERENCES users (id) ON DELETE CASCADE,
  target_id uuid GENERATED ALWAYS AS (COALESCE(post_id, comment_id, reported_user_id)) STORED,
  -- NULL once the reporter's account is deleted; the report stays for the record.
  reporter_id uuid REFERENCES users (id) ON DELETE SET NULL,
  reason text NOT NULL,
  details text,
  -- open = waiting for an admin; resolved = acted on; dismissed = nothing wrong.
  status text NOT NULL DEFAULT 'open',
  resolved_by uuid REFERENCES users (id) ON DELETE SET NULL,
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT content_reports_target_type_valid CHECK (target_type IN ('post', 'comment', 'user')),
  CONSTRAINT content_reports_one_target CHECK (
    (target_type = 'post' AND post_id IS NOT NULL AND comment_id IS NULL AND reported_user_id IS NULL)
    OR (target_type = 'comment' AND comment_id IS NOT NULL AND post_id IS NULL AND reported_user_id IS NULL)
    OR (target_type = 'user' AND reported_user_id IS NOT NULL AND post_id IS NULL AND comment_id IS NULL)
  ),
  CONSTRAINT content_reports_reason_valid CHECK (
    reason IN ('SCAM', 'SPAM', 'MISLEADING', 'OFFENSIVE', 'HARASSMENT', 'IMPERSONATION', 'OTHER')
  ),
  CONSTRAINT content_reports_details_length CHECK (details IS NULL OR char_length(details) BETWEEN 1 AND 1000),
  CONSTRAINT content_reports_status_valid CHECK (status IN ('open', 'resolved', 'dismissed')),
  CONSTRAINT content_reports_resolution_fields CHECK (
    (status = 'open' AND resolved_at IS NULL AND resolved_by IS NULL AND resolution_note IS NULL)
    OR (status <> 'open' AND resolved_at IS NOT NULL)
  ),
  CONSTRAINT content_reports_resolution_note_length CHECK (
    resolution_note IS NULL OR char_length(resolution_note) BETWEEN 1 AND 1000
  )
);
-- One open report per member and target; once it is closed they can report again.
CREATE UNIQUE INDEX content_reports_one_open_per_reporter
  ON content_reports (target_type, target_id, reporter_id)
  WHERE status = 'open';
-- The admin queue: open reports grouped by target.
CREATE INDEX content_reports_open_idx ON content_reports (created_at, target_type, target_id) WHERE status = 'open';
CREATE INDEX content_reports_target_idx ON content_reports (target_type, target_id, created_at DESC);
CREATE INDEX content_reports_reporter_idx ON content_reports (reporter_id);

-- Posts and comments hidden automatically because several members reported them. They
-- use the removal columns (so every public query already hides them) with
-- removed_by NULL, and this flag. The cleanup never deletes them: they wait for an
-- admin, who either confirms the removal or puts them back.
ALTER TABLE posts
  ADD COLUMN removed_automatically boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT posts_removed_automatically_is_removed CHECK (NOT removed_automatically OR removed_at IS NOT NULL);
ALTER TABLE comments
  ADD COLUMN removed_automatically boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT comments_removed_automatically_is_removed CHECK (NOT removed_automatically OR removed_at IS NOT NULL);

-- Appeals against a suspension or a ban. One per sanction: a rejected appeal is final
-- for that sanction.
--   pending  -> waiting for an admin;
--   approved -> the sanction was lifted;
--   rejected -> the sanction stays, with the admin's note;
--   closed   -> the sanction ended or was lifted / replaced before a decision.
CREATE TABLE user_appeals (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  sanction_id uuid NOT NULL REFERENCES user_sanctions (id) ON DELETE CASCADE,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  decided_by uuid REFERENCES users (id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT user_appeals_one_per_sanction UNIQUE (sanction_id),
  CONSTRAINT user_appeals_message_length CHECK (char_length(message) BETWEEN 1 AND 2000),
  CONSTRAINT user_appeals_status_valid CHECK (status IN ('pending', 'approved', 'rejected', 'closed')),
  CONSTRAINT user_appeals_decision_fields CHECK (
    (status = 'pending' AND decided_at IS NULL AND decided_by IS NULL AND decision_note IS NULL)
    OR (status IN ('approved', 'rejected') AND decided_at IS NOT NULL AND decision_note IS NOT NULL)
    OR (status = 'closed' AND decided_at IS NOT NULL)
  ),
  CONSTRAINT user_appeals_decision_note_length CHECK (
    decision_note IS NULL OR char_length(decision_note) BETWEEN 1 AND 1000
  )
);
CREATE INDEX user_appeals_status_idx ON user_appeals (status, created_at, id);
CREATE INDEX user_appeals_user_idx ON user_appeals (user_id, created_at DESC);

-- New moderation log actions and target kind.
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

-- migrate:down

DELETE FROM moderation_actions
 WHERE action IN ('report.dismiss', 'report.resolve', 'appeal.approve', 'appeal.reject');
ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_action_valid;
ALTER TABLE moderation_actions
  ADD CONSTRAINT moderation_actions_action_valid CHECK (
    action IN (
      'user.suspend', 'user.ban', 'user.unban', 'user.role_change', 'user.logout_all',
      'post.remove', 'post.restore', 'post.delete',
      'comment.remove', 'comment.restore', 'comment.delete',
      'opportunity.remove', 'opportunity.restore', 'opportunity.delete',
      'opportunity.approve', 'opportunity.reject', 'opportunity.report_resolve',
      'update.remove', 'update.restore', 'update.delete'
    )
  );

DROP TABLE user_appeals;

ALTER TABLE comments
  DROP CONSTRAINT comments_removed_automatically_is_removed,
  DROP COLUMN removed_automatically;
ALTER TABLE posts
  DROP CONSTRAINT posts_removed_automatically_is_removed,
  DROP COLUMN removed_automatically;

DROP TABLE content_reports;
