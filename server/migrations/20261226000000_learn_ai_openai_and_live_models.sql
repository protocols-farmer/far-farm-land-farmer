-- migrate:up

-- Add OpenAI as a 3rd BYOK provider (chat, grading, TTS, STT) and store
-- per-key live-synced model lists so model dropdowns never rely on stale lists.

ALTER TABLE learn_ai_keys
  DROP CONSTRAINT learn_ai_keys_provider_valid,
  ADD CONSTRAINT learn_ai_keys_provider_valid CHECK (provider IN ('gemini', 'claude', 'openai')),
  ADD COLUMN synced_models jsonb NOT NULL DEFAULT '{"chat":[],"tts":[],"stt":[]}'::jsonb,
  ADD COLUMN models_synced_at timestamptz,
  ADD CONSTRAINT learn_ai_keys_synced_models_object CHECK (jsonb_typeof(synced_models) = 'object');

ALTER TABLE learn_ai_settings
  DROP CONSTRAINT learn_ai_settings_provider_valid,
  DROP CONSTRAINT learn_ai_settings_tts_engine_valid,
  DROP CONSTRAINT learn_ai_settings_stt_engine_valid,
  ADD CONSTRAINT learn_ai_settings_provider_valid CHECK (provider IN ('gemini', 'claude', 'openai')),
  ADD CONSTRAINT learn_ai_settings_tts_engine_valid CHECK (tts_engine IN ('browser', 'gemini', 'openai')),
  ADD CONSTRAINT learn_ai_settings_stt_engine_valid CHECK (stt_engine IN ('browser', 'gemini', 'openai')),
  ADD COLUMN openai_model text,
  ADD COLUMN openai_tts_model text,
  ADD COLUMN openai_tts_voice text,
  ADD COLUMN openai_stt_model text;

ALTER TABLE learn_ai_chats
  DROP CONSTRAINT learn_ai_chats_provider_valid,
  ADD CONSTRAINT learn_ai_chats_provider_valid CHECK (
    provider IS NULL OR provider IN ('gemini', 'claude', 'openai')
  );

ALTER TABLE learn_ai_messages
  DROP CONSTRAINT learn_ai_messages_provider_valid,
  ADD CONSTRAINT learn_ai_messages_provider_valid CHECK (
    provider IS NULL OR provider IN ('gemini', 'claude', 'openai', 'test')
  );

ALTER TABLE learn_homework_submissions
  DROP CONSTRAINT learn_homework_submissions_ai_provider_valid,
  ADD CONSTRAINT learn_homework_submissions_ai_provider_valid CHECK (
    ai_draft_provider IS NULL OR ai_draft_provider IN ('gemini', 'claude', 'openai')
  );

-- migrate:down

UPDATE learn_homework_submissions
SET ai_draft_provider = NULL, ai_draft_model = NULL
WHERE ai_draft_provider = 'openai';

UPDATE learn_ai_messages
SET provider = NULL
WHERE provider = 'openai';

UPDATE learn_ai_chats
SET provider = NULL, model = NULL
WHERE provider = 'openai';

UPDATE learn_ai_settings
SET provider = 'gemini'
WHERE provider = 'openai';

UPDATE learn_ai_settings
SET tts_engine = 'browser'
WHERE tts_engine = 'openai';

UPDATE learn_ai_settings
SET stt_engine = 'browser'
WHERE stt_engine = 'openai';

DELETE FROM learn_ai_keys WHERE provider = 'openai';

ALTER TABLE learn_homework_submissions
  DROP CONSTRAINT learn_homework_submissions_ai_provider_valid,
  ADD CONSTRAINT learn_homework_submissions_ai_provider_valid CHECK (
    ai_draft_provider IS NULL OR ai_draft_provider IN ('gemini', 'claude')
  );

ALTER TABLE learn_ai_messages
  DROP CONSTRAINT learn_ai_messages_provider_valid,
  ADD CONSTRAINT learn_ai_messages_provider_valid CHECK (
    provider IS NULL OR provider IN ('gemini', 'claude', 'test')
  );

ALTER TABLE learn_ai_chats
  DROP CONSTRAINT learn_ai_chats_provider_valid,
  ADD CONSTRAINT learn_ai_chats_provider_valid CHECK (
    provider IS NULL OR provider IN ('gemini', 'claude')
  );

ALTER TABLE learn_ai_settings
  DROP CONSTRAINT learn_ai_settings_stt_engine_valid,
  DROP CONSTRAINT learn_ai_settings_tts_engine_valid,
  DROP CONSTRAINT learn_ai_settings_provider_valid,
  DROP COLUMN openai_stt_model,
  DROP COLUMN openai_tts_voice,
  DROP COLUMN openai_tts_model,
  DROP COLUMN openai_model,
  ADD CONSTRAINT learn_ai_settings_provider_valid CHECK (provider IN ('gemini', 'claude')),
  ADD CONSTRAINT learn_ai_settings_tts_engine_valid CHECK (tts_engine IN ('browser', 'gemini')),
  ADD CONSTRAINT learn_ai_settings_stt_engine_valid CHECK (stt_engine IN ('browser', 'gemini'));

ALTER TABLE learn_ai_keys
  DROP CONSTRAINT learn_ai_keys_synced_models_object,
  DROP COLUMN models_synced_at,
  DROP COLUMN synced_models,
  DROP CONSTRAINT learn_ai_keys_provider_valid,
  ADD CONSTRAINT learn_ai_keys_provider_valid CHECK (provider IN ('gemini', 'claude'));
