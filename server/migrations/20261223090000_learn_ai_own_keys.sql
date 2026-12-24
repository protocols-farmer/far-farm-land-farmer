-- migrate:up

-- Learn's AI runs on each member's own key (Gemini and/or Claude): the app has no key of
-- its own. Keys are stored encrypted (AES-256-GCM with LEARN_AI_KEY_SECRET); the browser
-- only ever sees the last 4 characters. No daily limit any more: the member's own
-- provider plan limits them.
CREATE TABLE learn_ai_keys (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  -- "v1.<iv>.<tag>.<ciphertext>", base64url parts.
  encrypted_key text NOT NULL,
  -- The last 4 characters, to show which key is saved.
  key_hint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider),

  CONSTRAINT learn_ai_keys_provider_valid CHECK (provider IN ('gemini', 'claude')),
  CONSTRAINT learn_ai_keys_hint_length CHECK (char_length(key_hint) BETWEEN 1 AND 4)
);

-- Each member's default model per AI (NULL = the model list's default). Model ids are
-- checked against the model lists in code (learn/gemini, learn/claude), which change.
ALTER TABLE learn_ai_settings
  ADD COLUMN gemini_model text,
  ADD COLUMN claude_model text;

-- Each chat's AI and model (NULL = the member's defaults when the chat is used).
ALTER TABLE learn_ai_chats
  ADD COLUMN provider text,
  ADD COLUMN model text,
  ADD CONSTRAINT learn_ai_chats_provider_valid CHECK (provider IS NULL OR provider IN ('gemini', 'claude'));

DROP TABLE learn_ai_usage;

-- migrate:down

CREATE TABLE learn_ai_usage (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX learn_ai_usage_user_idx ON learn_ai_usage (user_id, created_at);

ALTER TABLE learn_ai_chats
  DROP CONSTRAINT learn_ai_chats_provider_valid,
  DROP COLUMN model,
  DROP COLUMN provider;

ALTER TABLE learn_ai_settings
  DROP COLUMN claude_model,
  DROP COLUMN gemini_model;

DROP TABLE learn_ai_keys;
