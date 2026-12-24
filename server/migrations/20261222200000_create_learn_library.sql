-- migrate:up

-- Learn, phase 1: the library. Every member has shelves; a shelf holds documents.
-- A document is an uploaded file (PDF, Word, plain text, Markdown) or a note written
-- in the app. Nothing here is public: a shelf or a document can be shared with a
-- secret link (share_token), which logged-in members can open read-only.
CREATE TABLE learn_shelves (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  share_token text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_shelves_name_length CHECK (char_length(name) BETWEEN 1 AND 60),
  CONSTRAINT learn_shelves_description_length CHECK (char_length(description) <= 300),
  CONSTRAINT learn_shelves_share_token_format CHECK (share_token IS NULL OR share_token ~ '^[A-Za-z0-9_-]{32}$')
);
CREATE UNIQUE INDEX learn_shelves_owner_name_idx ON learn_shelves (owner_id, lower(name));
CREATE UNIQUE INDEX learn_shelves_share_token_idx ON learn_shelves (share_token) WHERE share_token IS NOT NULL;

CREATE TABLE learn_documents (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shelf_id uuid NOT NULL REFERENCES learn_shelves(id) ON DELETE CASCADE,
  -- pdf / docx: the original file is in Cloudinary (private, raw).
  -- text / markdown: the original text is kept here (body_text).
  -- note: written in the app; its content is body_html.
  kind text NOT NULL,
  title text NOT NULL,
  file_public_id text,
  file_name text,
  file_size_bytes bigint NOT NULL DEFAULT 0,
  mime_type text,
  -- Pages of text (learn_document_pages): real pages for a PDF, slices of about
  -- LEARN_PAGE_CHARS characters for everything else.
  page_count integer NOT NULL DEFAULT 0,
  -- What the reader shows for docx (converted), markdown (rendered) and notes; always
  -- sanitized before it is stored.
  body_html text,
  body_text text,
  share_token text,
  last_opened_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_documents_kind_valid CHECK (kind IN ('pdf', 'docx', 'text', 'markdown', 'note')),
  CONSTRAINT learn_documents_title_length CHECK (char_length(title) BETWEEN 1 AND 150),
  CONSTRAINT learn_documents_file_present CHECK (
    (kind IN ('pdf', 'docx') AND file_public_id IS NOT NULL AND file_name IS NOT NULL)
    OR (kind IN ('text', 'markdown', 'note') AND file_public_id IS NULL)
  ),
  CONSTRAINT learn_documents_body_present CHECK (
    (kind = 'pdf')
    OR (kind = 'docx' AND body_html IS NOT NULL)
    OR (kind = 'text' AND body_text IS NOT NULL)
    OR (kind = 'markdown' AND body_text IS NOT NULL AND body_html IS NOT NULL)
    OR (kind = 'note' AND body_html IS NOT NULL)
  ),
  CONSTRAINT learn_documents_size_valid CHECK (file_size_bytes >= 0),
  CONSTRAINT learn_documents_page_count_valid CHECK (page_count >= 0),
  CONSTRAINT learn_documents_share_token_format CHECK (share_token IS NULL OR share_token ~ '^[A-Za-z0-9_-]{32}$')
);
CREATE INDEX learn_documents_shelf_idx ON learn_documents (shelf_id, updated_at DESC);
CREATE INDEX learn_documents_owner_idx ON learn_documents (owner_id, updated_at DESC);
CREATE UNIQUE INDEX learn_documents_share_token_idx ON learn_documents (share_token) WHERE share_token IS NOT NULL;
CREATE INDEX learn_documents_title_trgm_idx ON learn_documents USING gin (title gin_trgm_ops);

-- The text of each page: what search reads now, and what the AI will read.
CREATE TABLE learn_document_pages (
  document_id uuid NOT NULL REFERENCES learn_documents(id) ON DELETE CASCADE,
  page_number integer NOT NULL,
  content text NOT NULL,
  search tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,

  PRIMARY KEY (document_id, page_number),
  CONSTRAINT learn_document_pages_number_valid CHECK (page_number >= 1)
);
CREATE INDEX learn_document_pages_search_idx ON learn_document_pages USING gin (search);

-- Files whose document is gone (deleted, its shelf deleted, its owner's account
-- deleted): the hourly cleanup removes them from Cloudinary, then from here.
CREATE TABLE learn_file_trash (
  public_id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION learn_documents_trash_file() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.file_public_id IS NOT NULL THEN
    INSERT INTO learn_file_trash (public_id) VALUES (OLD.file_public_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER learn_documents_trash_file_trigger
  AFTER DELETE ON learn_documents
  FOR EACH ROW EXECUTE FUNCTION learn_documents_trash_file();

-- migrate:down

DROP TRIGGER learn_documents_trash_file_trigger ON learn_documents;
DROP FUNCTION learn_documents_trash_file();
DROP TABLE learn_file_trash;
DROP TABLE learn_document_pages;
DROP TABLE learn_documents;
DROP TABLE learn_shelves;
