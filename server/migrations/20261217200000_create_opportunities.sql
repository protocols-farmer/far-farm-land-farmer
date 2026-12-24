-- migrate:up

-- Opportunities: jobs, internships, seasonal work and volunteering, posted by members.
--
-- Who publishes:
--   * content creators and both admins: published at once;
--   * every other member (verified email): saved as PENDING, seen only by them and the
--     reviewers (both admins), until a reviewer approves or rejects it (with a reason
--     the poster can read). A member edits a rejected opportunity to resubmit it.
--   * a member's edit of a published opportunity sends it back to PENDING (a harmless
--     post must not be approved and then turned into a scam). Changing only the
--     closing date is the exception: it needs no new review.
--
-- Every opportunity closes (closes_at, at most 90 days ahead, set by the app). A closed
-- one is no longer listed, but its page still opens and says it is closed.
--
-- Reports: members report published opportunities (scam, spam, ...). Three open reports
-- from different members put it back into the review queue (held_for_reports_at), so a
-- scam does not stay up while the reviewers are away.
CREATE TABLE opportunities (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- NULL = the poster deleted their account (the opportunity stays, as "Deleted user").
  poster_id uuid REFERENCES users (id) ON DELETE SET NULL,

  status text NOT NULL,

  title text NOT NULL,
  company_name text NOT NULL,
  company_website text,
  company_logo_url text,
  company_logo_public_id text,
  location text NOT NULL,
  employment_type text NOT NULL,
  work_mode text NOT NULL,

  -- Pay, whole units of the currency. All NULL = not given.
  salary_min integer,
  salary_max integer,
  salary_currency text,
  salary_period text,

  -- The plain text start of the description, for lists (no HTML).
  summary text NOT NULL,
  -- Rich text from the editor, SANITIZED by the app before it is saved (no images).
  description text NOT NULL,
  responsibilities text[] NOT NULL DEFAULT '{}',
  qualifications text[] NOT NULL DEFAULT '{}',

  -- How to apply: a link, an email address, or both.
  apply_url text,
  apply_email text,

  -- The tag names as text, for search. Kept in step with opportunity_tags by triggers.
  tag_names text NOT NULL DEFAULT '',

  closes_at timestamptz NOT NULL,
  -- When it was (last) sent for review: the review queue is first come, first served.
  submitted_at timestamptz NOT NULL DEFAULT now(),
  -- The first time it went public. Kept when it goes back to review and returns.
  published_at timestamptz,

  reviewed_by uuid REFERENCES users (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  -- Shown to the poster. Set only while rejected.
  rejection_reason text,
  -- Set when reports put it back into review.
  held_for_reports_at timestamptz,

  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', title), 'A') ||
    setweight(to_tsvector('simple', title), 'A') ||
    setweight(to_tsvector('english', company_name), 'B') ||
    setweight(to_tsvector('simple', company_name), 'B') ||
    setweight(to_tsvector('english', tag_names), 'B') ||
    setweight(to_tsvector('simple', tag_names), 'B') ||
    setweight(to_tsvector('simple', location), 'C') ||
    setweight(to_tsvector('english', description), 'D') ||
    setweight(to_tsvector('simple', description), 'D')
  ) STORED,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  -- The same rules are enforced by zod in the app (opportunities.schema.ts).
  CONSTRAINT opportunities_status_valid CHECK (status IN ('pending', 'published', 'rejected')),
  CONSTRAINT opportunities_title_length CHECK (char_length(title) BETWEEN 5 AND 120),
  CONSTRAINT opportunities_company_name_length CHECK (char_length(company_name) BETWEEN 2 AND 100),
  CONSTRAINT opportunities_location_length CHECK (char_length(location) BETWEEN 2 AND 100),
  CONSTRAINT opportunities_employment_type_valid CHECK (
    employment_type IN ('FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERNSHIP', 'SEASONAL', 'VOLUNTEER')
  ),
  CONSTRAINT opportunities_work_mode_valid CHECK (work_mode IN ('ON_SITE', 'HYBRID', 'REMOTE')),
  CONSTRAINT opportunities_company_website_https CHECK (
    company_website IS NULL
    OR (company_website LIKE 'https://%' AND char_length(company_website) <= 2048)
  ),
  CONSTRAINT opportunities_logo_together CHECK (
    (company_logo_url IS NULL) = (company_logo_public_id IS NULL)
  ),
  CONSTRAINT opportunities_logo_https CHECK (company_logo_url IS NULL OR company_logo_url LIKE 'https://%'),
  -- Pay: nothing, or at least a minimum with its currency and period.
  CONSTRAINT opportunities_salary_complete CHECK (
    (salary_min IS NULL AND salary_max IS NULL AND salary_currency IS NULL AND salary_period IS NULL)
    OR (salary_min IS NOT NULL AND salary_currency IS NOT NULL AND salary_period IS NOT NULL)
  ),
  CONSTRAINT opportunities_salary_range CHECK (
    salary_min IS NULL OR (salary_min >= 0 AND (salary_max IS NULL OR salary_max >= salary_min))
  ),
  CONSTRAINT opportunities_salary_currency_format CHECK (salary_currency IS NULL OR salary_currency ~ '^[A-Z]{3}$'),
  CONSTRAINT opportunities_salary_period_valid CHECK (
    salary_period IS NULL OR salary_period IN ('HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR')
  ),
  CONSTRAINT opportunities_summary_length CHECK (char_length(summary) BETWEEN 1 AND 300),
  CONSTRAINT opportunities_description_length CHECK (char_length(description) BETWEEN 1 AND 60000),
  CONSTRAINT opportunities_responsibilities_count CHECK (cardinality(responsibilities) <= 15),
  CONSTRAINT opportunities_qualifications_count CHECK (cardinality(qualifications) <= 15),
  CONSTRAINT opportunities_apply_somewhere CHECK (apply_url IS NOT NULL OR apply_email IS NOT NULL),
  CONSTRAINT opportunities_apply_url_https CHECK (
    apply_url IS NULL OR (apply_url LIKE 'https://%' AND char_length(apply_url) <= 2048)
  ),
  CONSTRAINT opportunities_apply_email_length CHECK (apply_email IS NULL OR char_length(apply_email) <= 254),
  CONSTRAINT opportunities_published_has_date CHECK (status <> 'published' OR published_at IS NOT NULL),
  CONSTRAINT opportunities_rejected_has_reason CHECK (
    (status = 'rejected') = (rejection_reason IS NOT NULL)
  ),
  CONSTRAINT opportunities_rejection_reason_length CHECK (
    rejection_reason IS NULL OR char_length(rejection_reason) BETWEEN 10 AND 500
  )
);

CREATE TRIGGER opportunities_set_updated_at
  BEFORE UPDATE ON opportunities
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Public list, newest first and closing soonest first (published only; "still open" is
-- checked against now(), which can't be part of an index).
CREATE INDEX opportunities_published_newest_idx
  ON opportunities (published_at DESC, id DESC)
  WHERE status = 'published';
CREATE INDEX opportunities_published_closing_idx
  ON opportunities (closes_at ASC, id ASC)
  WHERE status = 'published';
-- "My opportunities", newest first.
CREATE INDEX opportunities_poster_newest_idx ON opportunities (poster_id, created_at DESC, id DESC);
-- The review queue, oldest submission first.
CREATE INDEX opportunities_review_queue_idx
  ON opportunities (submitted_at ASC, id ASC)
  WHERE status = 'pending';
CREATE INDEX opportunities_search_idx ON opportunities USING gin (search_vector);

-- --- Tags (the same tags table as posts) ---------------------------------------------
CREATE TABLE opportunity_tags (
  opportunity_id uuid NOT NULL REFERENCES opportunities (id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  CONSTRAINT opportunity_tags_pkey PRIMARY KEY (opportunity_id, tag_id)
);
CREATE INDEX opportunity_tags_tag_idx ON opportunity_tags (tag_id, opportunity_id);

-- Statement level, like post_tags: one rewrite of the opportunity per statement.
CREATE FUNCTION sync_opportunity_tag_names_after_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE opportunities o
     SET tag_names = COALESCE(
           (SELECT string_agg(t.name, ' ' ORDER BY t.name)
              FROM opportunity_tags ot
              JOIN tags t ON t.id = ot.tag_id
             WHERE ot.opportunity_id = o.id),
           '')
   WHERE o.id IN (SELECT DISTINCT added.opportunity_id FROM added);
  RETURN NULL;
END;
$$;

CREATE FUNCTION sync_opportunity_tag_names_after_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE opportunities o
     SET tag_names = COALESCE(
           (SELECT string_agg(t.name, ' ' ORDER BY t.name)
              FROM opportunity_tags ot
              JOIN tags t ON t.id = ot.tag_id
             WHERE ot.opportunity_id = o.id),
           '')
   WHERE o.id IN (SELECT DISTINCT removed.opportunity_id FROM removed);
  RETURN NULL;
END;
$$;

CREATE TRIGGER opportunity_tags_sync_names_on_insert
  AFTER INSERT ON opportunity_tags
  REFERENCING NEW TABLE AS added
  FOR EACH STATEMENT EXECUTE FUNCTION sync_opportunity_tag_names_after_insert();

CREATE TRIGGER opportunity_tags_sync_names_on_delete
  AFTER DELETE ON opportunity_tags
  REFERENCING OLD TABLE AS removed
  FOR EACH STATEMENT EXECUTE FUNCTION sync_opportunity_tag_names_after_delete();

-- --- Reports -----------------------------------------------------------------------------
CREATE TABLE opportunity_reports (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  opportunity_id uuid NOT NULL REFERENCES opportunities (id) ON DELETE CASCADE,
  -- NULL = the reporter deleted their account (the report still counts as evidence).
  reporter_id uuid REFERENCES users (id) ON DELETE SET NULL,
  reason text NOT NULL,
  details text,
  status text NOT NULL DEFAULT 'open',
  resolved_by uuid REFERENCES users (id) ON DELETE SET NULL,
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT opportunity_reports_reason_valid CHECK (
    reason IN ('SCAM', 'SPAM', 'MISLEADING', 'OFFENSIVE', 'EXPIRED', 'DUPLICATE', 'OTHER')
  ),
  CONSTRAINT opportunity_reports_details_length CHECK (details IS NULL OR char_length(details) BETWEEN 1 AND 1000),
  CONSTRAINT opportunity_reports_status_valid CHECK (status IN ('open', 'resolved', 'dismissed')),
  CONSTRAINT opportunity_reports_resolved_together CHECK (
    (status = 'open') = (resolved_at IS NULL)
  ),
  CONSTRAINT opportunity_reports_note_length CHECK (
    resolution_note IS NULL OR char_length(resolution_note) BETWEEN 1 AND 500
  )
);

-- One OPEN report per member per opportunity (they may report again once it is closed).
CREATE UNIQUE INDEX opportunity_reports_one_open_per_reporter
  ON opportunity_reports (opportunity_id, reporter_id)
  WHERE status = 'open' AND reporter_id IS NOT NULL;
-- The reviewers' list of open reports, newest first.
CREATE INDEX opportunity_reports_open_newest_idx
  ON opportunity_reports (created_at DESC, id DESC)
  WHERE status = 'open';
CREATE INDEX opportunity_reports_opportunity_idx ON opportunity_reports (opportunity_id);

-- migrate:down

DROP TABLE opportunity_reports;
DROP TRIGGER opportunity_tags_sync_names_on_delete ON opportunity_tags;
DROP TRIGGER opportunity_tags_sync_names_on_insert ON opportunity_tags;
DROP FUNCTION sync_opportunity_tag_names_after_delete();
DROP FUNCTION sync_opportunity_tag_names_after_insert();
DROP TABLE opportunity_tags;
DROP TABLE opportunities;
