-- migrate:up

-- Deleting an account is no longer immediate. It is scheduled:
--   deletion_requested_at = when the owner asked,
--   delete_after          = when the hourly cleanup removes the row for good.
-- Until then the account is hidden everywhere (profile, author names, follower lists)
-- and can't be used, but logging in again offers to keep it, which clears both
-- columns. After delete_after the cleanup runs the same hard delete as before: the
-- user row goes, its posts, comments and opportunities stay as "Deleted user".
ALTER TABLE users
  ADD COLUMN deletion_requested_at timestamptz,
  ADD COLUMN delete_after timestamptz,
  ADD CONSTRAINT users_deletion_fields_together CHECK (
    (deletion_requested_at IS NULL) = (delete_after IS NULL)
  ),
  ADD CONSTRAINT users_delete_after_later CHECK (
    delete_after IS NULL OR delete_after > deletion_requested_at
  );

-- The cleanup looks only at scheduled accounts: a small partial index.
CREATE INDEX users_delete_after_idx ON users (delete_after) WHERE delete_after IS NOT NULL;

-- Sessions ended because the owner deleted the account.
ALTER TABLE refresh_tokens DROP CONSTRAINT refresh_tokens_revoked_reason_valid;
ALTER TABLE refresh_tokens
  ADD CONSTRAINT refresh_tokens_revoked_reason_valid CHECK (
    revoked_reason IN (
      'rotated', 'logout', 'logout_all', 'reuse_detected',
      'password_reset', 'password_changed', 'banned', 'account_linked',
      'account_deleted'
    )
  );

-- migrate:down

-- Rows with the new reason can't satisfy the old CHECK: call them logout_all, which
-- is what they were (every session of the user ended at once).
UPDATE refresh_tokens SET revoked_reason = 'logout_all' WHERE revoked_reason = 'account_deleted';
ALTER TABLE refresh_tokens DROP CONSTRAINT refresh_tokens_revoked_reason_valid;
ALTER TABLE refresh_tokens
  ADD CONSTRAINT refresh_tokens_revoked_reason_valid CHECK (
    revoked_reason IN (
      'rotated', 'logout', 'logout_all', 'reuse_detected',
      'password_reset', 'password_changed', 'banned', 'account_linked'
    )
  );

DROP INDEX users_delete_after_idx;
ALTER TABLE users
  DROP CONSTRAINT users_delete_after_later,
  DROP CONSTRAINT users_deletion_fields_together,
  DROP COLUMN delete_after,
  DROP COLUMN deletion_requested_at;
