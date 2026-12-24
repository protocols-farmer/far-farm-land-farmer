-- migrate:up

-- Learn, phase 2: the AI tutor. Each member picks the AI they talk to (Gemini or
-- Claude). Chats are private to their owner: either about one document (shown beside
-- it in the reader) or general (the "Ask AI" page). A chat can also read up to 5 other
-- documents of its owner's library. Messages are kept until the chat is deleted.
CREATE TABLE learn_ai_settings (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'gemini',
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_ai_settings_provider_valid CHECK (provider IN ('gemini', 'claude'))
);

CREATE TABLE learn_ai_chats (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- NULL = a general chat. A chat about a document goes when the document goes.
  document_id uuid REFERENCES learn_documents(id) ON DELETE CASCADE,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Moved forward by every message: the newest chat comes first.
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_ai_chats_title_length CHECK (char_length(title) BETWEEN 1 AND 100)
);
CREATE INDEX learn_ai_chats_owner_idx ON learn_ai_chats (owner_id, updated_at DESC);
CREATE INDEX learn_ai_chats_document_idx ON learn_ai_chats (document_id, updated_at DESC) WHERE document_id IS NOT NULL;

-- The other documents a chat reads (at most 5, checked by the API).
CREATE TABLE learn_ai_chat_documents (
  chat_id uuid NOT NULL REFERENCES learn_ai_chats(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES learn_documents(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, document_id)
);
CREATE INDEX learn_ai_chat_documents_document_idx ON learn_ai_chat_documents (document_id);

CREATE TABLE learn_ai_messages (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  chat_id uuid NOT NULL REFERENCES learn_ai_chats(id) ON DELETE CASCADE,
  role text NOT NULL,
  content text NOT NULL,
  -- What the question pointed at (user messages): the page, a selected passage, and
  -- whether a picture of the screen came with it (the picture itself isn't kept).
  page_number integer,
  selection text,
  had_image boolean NOT NULL DEFAULT false,
  -- Which pages the answer was given (assistant messages): [{documentId, title, page}].
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Who answered (assistant messages), and how it ended.
  provider text,
  model text,
  status text NOT NULL DEFAULT 'complete',
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT learn_ai_messages_role_valid CHECK (role IN ('user', 'assistant')),
  CONSTRAINT learn_ai_messages_content_length CHECK (char_length(content) <= 100000),
  CONSTRAINT learn_ai_messages_selection_length CHECK (selection IS NULL OR char_length(selection) <= 4000),
  CONSTRAINT learn_ai_messages_page_positive CHECK (page_number IS NULL OR page_number >= 1),
  CONSTRAINT learn_ai_messages_provider_valid CHECK (provider IS NULL OR provider IN ('gemini', 'claude', 'test')),
  CONSTRAINT learn_ai_messages_status_valid CHECK (status IN ('complete', 'failed', 'stopped', 'cut_short'))
);
CREATE INDEX learn_ai_messages_chat_idx ON learn_ai_messages (chat_id, created_at);

-- One row per question asked, for the daily limit. Not tied to the chat, so deleting
-- chats doesn't reset the count; old rows are removed by the hourly Learn cleanup.
CREATE TABLE learn_ai_usage (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX learn_ai_usage_user_idx ON learn_ai_usage (user_id, created_at);

-- migrate:down

DROP TABLE learn_ai_usage;
DROP TABLE learn_ai_messages;
DROP TABLE learn_ai_chat_documents;
DROP TABLE learn_ai_chats;
DROP TABLE learn_ai_settings;
