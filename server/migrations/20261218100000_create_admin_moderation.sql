-- migrate:up

-- ---------------------------------------------------------------------------
-- 1. Moderation log: every action an admin takes, kept for good.
-- ---------------------------------------------------------------------------
-- actor_id / subject_user_id are SET NULL when those accounts are deleted, so the
-- log outlives them; actor_username and subject_username keep the names as they
-- were at the time, which is what an audit needs.
CREATE TABLE moderation_actions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  actor_id uuid REFERENCES users (id) ON DELETE SET NULL,
  actor_username text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  -- The person the action is about: the user acted on, or the author of the content.
  -- NULL when the content had no author any more ("Deleted user").
  subject_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
  subject_username text,
  -- Required for every action that hurts someone (removal, suspension, ban...); the
  -- app enforces which ones. Shown to the person when they are told.
  reason text,
  -- Facts of the action: the title of removed content, the role before and after,
  -- when a suspension ends... Never a password, token or email body.
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT moderation_actions_action_valid CHECK (
    action IN (
      'user.suspend', 'user.ban', 'user.unban', 'user.role_change', 'user.logout_all',
      'post.remove', 'post.restore', 'post.delete',
      'comment.remove', 'comment.restore', 'comment.delete',
      'opportunity.remove', 'opportunity.restore', 'opportunity.delete',
      'opportunity.approve', 'opportunity.reject', 'opportunity.report_resolve',
      'update.remove', 'update.restore', 'update.delete'
    )
  ),
  CONSTRAINT moderation_actions_target_type_valid CHECK (
    target_type IN ('user', 'post', 'comment', 'opportunity', 'update')
  ),
  CONSTRAINT moderation_actions_reason_length CHECK (
    reason IS NULL OR char_length(reason) BETWEEN 1 AND 2000
  ),
  CONSTRAINT moderation_actions_details_object CHECK (jsonb_typeof(details) = 'object')
);

-- Newest first, all of it or one admin / one person / one piece of content.
CREATE INDEX moderation_actions_created_idx ON moderation_actions (created_at DESC, id DESC);
CREATE INDEX moderation_actions_actor_idx ON moderation_actions (actor_id, created_at DESC);
CREATE INDEX moderation_actions_subject_idx ON moderation_actions (subject_user_id, created_at DESC);
CREATE INDEX moderation_actions_target_idx ON moderation_actions (target_type, target_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Sanctions: the history of suspensions and bans of each account.
-- ---------------------------------------------------------------------------
-- The CURRENT state stays on users (status, banned_until, ban_reason, banned_at),
-- which login, refresh and every visibility filter already read. This table is the
-- record behind it: who decided, why, until when, and whether it was lifted early.
--   suspension -> ends_at set (users.banned_until = ends_at)
--   ban        -> ends_at NULL (permanent, users.banned_until NULL)
CREATE TABLE user_sanctions (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind text NOT NULL,
  reason text NOT NULL,
  ends_at timestamptz,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Set when an admin lifts it early, or when a newer sanction replaces it.
  lifted_at timestamptz,
  lifted_by uuid REFERENCES users (id) ON DELETE SET NULL,
  lift_reason text,

  CONSTRAINT user_sanctions_kind_valid CHECK (kind IN ('suspension', 'ban')),
  CONSTRAINT user_sanctions_ends_at_matches_kind CHECK (
    (kind = 'suspension' AND ends_at IS NOT NULL AND ends_at > created_at)
    OR (kind = 'ban' AND ends_at IS NULL)
  ),
  CONSTRAINT user_sanctions_reason_length CHECK (char_length(reason) BETWEEN 1 AND 2000),
  CONSTRAINT user_sanctions_lift_reason_length CHECK (
    lift_reason IS NULL OR char_length(lift_reason) BETWEEN 1 AND 2000
  ),
  CONSTRAINT user_sanctions_lifted_fields_together CHECK (
    lifted_at IS NOT NULL OR (lifted_by IS NULL AND lift_reason IS NULL)
  )
);

CREATE INDEX user_sanctions_user_idx ON user_sanctions (user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 3. Removal by a moderator: hidden, kept 30 days so it can be put back.
-- ---------------------------------------------------------------------------
-- removed_at set = hidden from everyone (the author too) except the admin API.
-- After 30 days the hourly cleanup deletes it for good, like a normal delete.
-- removed_by is SET NULL if that admin's account is deleted; the moderation log keeps
-- their name.
ALTER TABLE posts
  ADD COLUMN removed_at timestamptz,
  ADD COLUMN removed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN removal_reason text,
  ADD CONSTRAINT posts_removal_fields_together CHECK (
    (removed_at IS NULL) = (removal_reason IS NULL)
    AND (removed_at IS NOT NULL OR removed_by IS NULL)
  ),
  ADD CONSTRAINT posts_removal_reason_length CHECK (
    removal_reason IS NULL OR char_length(removal_reason) BETWEEN 1 AND 2000
  );
CREATE INDEX posts_removed_idx ON posts (removed_at) WHERE removed_at IS NOT NULL;

-- A removed comment keeps its place in the thread (replies hang under it) and its
-- text, which the API stops showing until it is put back.
ALTER TABLE comments
  ADD COLUMN removed_at timestamptz,
  ADD COLUMN removed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN removal_reason text,
  ADD CONSTRAINT comments_removal_fields_together CHECK (
    (removed_at IS NULL) = (removal_reason IS NULL)
    AND (removed_at IS NOT NULL OR removed_by IS NULL)
  ),
  ADD CONSTRAINT comments_removal_reason_length CHECK (
    removal_reason IS NULL OR char_length(removal_reason) BETWEEN 1 AND 2000
  ),
  -- A comment deleted by its author can't also be "removed".
  ADD CONSTRAINT comments_removed_not_deleted CHECK (
    removed_at IS NULL OR deleted_at IS NULL
  );
CREATE INDEX comments_removed_idx ON comments (removed_at) WHERE removed_at IS NOT NULL;

ALTER TABLE opportunities
  ADD COLUMN removed_at timestamptz,
  ADD COLUMN removed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN removal_reason text,
  ADD CONSTRAINT opportunities_removal_fields_together CHECK (
    (removed_at IS NULL) = (removal_reason IS NULL)
    AND (removed_at IS NOT NULL OR removed_by IS NULL)
  ),
  ADD CONSTRAINT opportunities_removal_reason_length CHECK (
    removal_reason IS NULL OR char_length(removal_reason) BETWEEN 1 AND 2000
  );
CREATE INDEX opportunities_removed_idx ON opportunities (removed_at) WHERE removed_at IS NOT NULL;

ALTER TABLE app_updates
  ADD COLUMN removed_at timestamptz,
  ADD COLUMN removed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN removal_reason text,
  ADD CONSTRAINT app_updates_removal_fields_together CHECK (
    (removed_at IS NULL) = (removal_reason IS NULL)
    AND (removed_at IS NOT NULL OR removed_by IS NULL)
  ),
  ADD CONSTRAINT app_updates_removal_reason_length CHECK (
    removal_reason IS NULL OR char_length(removal_reason) BETWEEN 1 AND 2000
  );
CREATE INDEX app_updates_removed_idx ON app_updates (removed_at) WHERE removed_at IS NOT NULL;

-- A comment is counted in post_stats.comments_count only while it is neither deleted
-- (a "[deleted]" placeholder) nor removed by a moderator. Removing takes it off the
-- count, putting it back adds it again, and the trigger also fires on removed_at so
-- every path (admin, cleanup) keeps the number right without extra code.
CREATE OR REPLACE FUNCTION comments_update_counts() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.parent_id IS NOT NULL THEN
      UPDATE comments SET replies_count = replies_count + 1 WHERE id = NEW.parent_id;
    END IF;
    UPDATE post_stats SET comments_count = comments_count + 1 WHERE post_id = NEW.post_id;
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.parent_id IS NOT NULL THEN
      UPDATE comments SET replies_count = replies_count - 1 WHERE id = OLD.parent_id;
    END IF;
    -- A placeholder or a removed comment was already taken off the count.
    IF OLD.deleted_at IS NULL AND OLD.removed_at IS NULL THEN
      UPDATE post_stats SET comments_count = comments_count - 1 WHERE post_id = OLD.post_id;
    END IF;
    RETURN NULL;
  END IF;

  -- UPDATE of deleted_at or removed_at.
  IF (OLD.deleted_at IS NULL AND OLD.removed_at IS NULL)
     AND NOT (NEW.deleted_at IS NULL AND NEW.removed_at IS NULL) THEN
    UPDATE post_stats SET comments_count = comments_count - 1 WHERE post_id = NEW.post_id;
  END IF;
  IF NOT (OLD.deleted_at IS NULL AND OLD.removed_at IS NULL)
     AND (NEW.deleted_at IS NULL AND NEW.removed_at IS NULL) THEN
    UPDATE post_stats SET comments_count = comments_count + 1 WHERE post_id = NEW.post_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER comments_update_counts_on_soft_delete ON comments;
CREATE TRIGGER comments_update_counts_on_soft_delete
  AFTER UPDATE OF deleted_at, removed_at ON comments
  FOR EACH ROW EXECUTE FUNCTION comments_update_counts();

-- Admin lists of members search by name, username and email (ILIKE '%...%').
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX users_admin_search_idx ON users
  USING gin ((lower(username) || ' ' || lower(display_name) || ' ' || lower(email)) gin_trgm_ops);
CREATE INDEX users_created_idx ON users (created_at DESC, id DESC);

-- migrate:down

-- The comment counter back to the version without removal. Removed comments become
-- ordinary comments again once removed_at is gone, so the count is rebuilt.
DROP TRIGGER comments_update_counts_on_soft_delete ON comments;
CREATE OR REPLACE FUNCTION comments_update_counts() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.parent_id IS NOT NULL THEN
      UPDATE comments SET replies_count = replies_count + 1 WHERE id = NEW.parent_id;
    END IF;
    UPDATE post_stats SET comments_count = comments_count + 1 WHERE post_id = NEW.post_id;
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.parent_id IS NOT NULL THEN
      UPDATE comments SET replies_count = replies_count - 1 WHERE id = OLD.parent_id;
    END IF;
    -- A placeholder was already taken off the count when it was deleted.
    IF OLD.deleted_at IS NULL THEN
      UPDATE post_stats SET comments_count = comments_count - 1 WHERE post_id = OLD.post_id;
    END IF;
    RETURN NULL;
  END IF;

  -- UPDATE: a comment became a "[deleted]" placeholder.
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE post_stats SET comments_count = comments_count - 1 WHERE post_id = NEW.post_id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER comments_update_counts_on_soft_delete
  AFTER UPDATE OF deleted_at ON comments
  FOR EACH ROW EXECUTE FUNCTION comments_update_counts();
UPDATE post_stats ps
   SET comments_count = (SELECT count(*) FROM comments c WHERE c.post_id = ps.post_id AND c.deleted_at IS NULL);

DROP INDEX users_created_idx;
DROP INDEX users_admin_search_idx;
-- pg_trgm is left installed: other migrations may use it.

DROP INDEX app_updates_removed_idx;
ALTER TABLE app_updates
  DROP CONSTRAINT app_updates_removal_reason_length,
  DROP CONSTRAINT app_updates_removal_fields_together,
  DROP COLUMN removal_reason,
  DROP COLUMN removed_by,
  DROP COLUMN removed_at;

DROP INDEX opportunities_removed_idx;
ALTER TABLE opportunities
  DROP CONSTRAINT opportunities_removal_reason_length,
  DROP CONSTRAINT opportunities_removal_fields_together,
  DROP COLUMN removal_reason,
  DROP COLUMN removed_by,
  DROP COLUMN removed_at;

DROP INDEX comments_removed_idx;
ALTER TABLE comments
  DROP CONSTRAINT comments_removed_not_deleted,
  DROP CONSTRAINT comments_removal_reason_length,
  DROP CONSTRAINT comments_removal_fields_together,
  DROP COLUMN removal_reason,
  DROP COLUMN removed_by,
  DROP COLUMN removed_at;

DROP INDEX posts_removed_idx;
ALTER TABLE posts
  DROP CONSTRAINT posts_removal_reason_length,
  DROP CONSTRAINT posts_removal_fields_together,
  DROP COLUMN removal_reason,
  DROP COLUMN removed_by,
  DROP COLUMN removed_at;

DROP TABLE user_sanctions;
DROP TABLE moderation_actions;
