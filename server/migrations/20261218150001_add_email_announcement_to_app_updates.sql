-- migrate:up

-- An update can be emailed once to the people subscribed to its topic (APP_UPDATE ->
-- platform_updates; MARKETING, COMMUNITY -> news_and_offers). These record who did it,
-- when, and how many emails were queued, after the outbox rows themselves are cleaned up.
ALTER TABLE app_updates
  ADD COLUMN emailed_at timestamptz,
  ADD COLUMN emailed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  ADD COLUMN emailed_topic text,
  ADD COLUMN emailed_count integer,
  ADD CONSTRAINT app_updates_emailed_topic_valid CHECK (
    emailed_topic IS NULL OR emailed_topic IN ('platform_updates', 'news_and_offers')
  ),
  ADD CONSTRAINT app_updates_emailed_complete CHECK (
    (emailed_at IS NULL) = (emailed_topic IS NULL)
    AND (emailed_at IS NULL) = (emailed_count IS NULL)
  );

-- migrate:down

ALTER TABLE app_updates
  DROP CONSTRAINT app_updates_emailed_complete,
  DROP CONSTRAINT app_updates_emailed_topic_valid,
  DROP COLUMN emailed_count,
  DROP COLUMN emailed_topic,
  DROP COLUMN emailed_by,
  DROP COLUMN emailed_at;
