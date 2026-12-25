-- migrate:up

-- Learn: track share counts for shared shelves and shared documents (matching posts.shares_count).

ALTER TABLE learn_shelves
  ADD COLUMN shares_count integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT learn_shelves_shares_count_valid CHECK (shares_count >= 0);

ALTER TABLE learn_documents
  ADD COLUMN shares_count integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT learn_documents_shares_count_valid CHECK (shares_count >= 0);

-- migrate:down

ALTER TABLE learn_documents
  DROP CONSTRAINT IF EXISTS learn_documents_shares_count_valid,
  DROP COLUMN IF EXISTS shares_count;

ALTER TABLE learn_shelves
  DROP CONSTRAINT IF EXISTS learn_shelves_shares_count_valid,
  DROP COLUMN IF EXISTS shares_count;
