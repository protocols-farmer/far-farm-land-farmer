-- migrate:up

-- Learn, phase 6: audio preferences (Text-to-Speech and Speech-to-Text).
-- Both free built-in browser voices/dictation and Gemini audio models (on the member's
-- own Gemini key) are supported; browser is the default so everything works with no key.

ALTER TABLE learn_ai_settings
  ADD COLUMN tts_engine text NOT NULL DEFAULT 'browser',
  ADD COLUMN tts_model text,
  ADD COLUMN tts_voice text,
  ADD COLUMN stt_engine text NOT NULL DEFAULT 'browser',
  ADD COLUMN stt_model text,
  ADD CONSTRAINT learn_ai_settings_tts_engine_valid CHECK (tts_engine IN ('browser', 'gemini')),
  ADD CONSTRAINT learn_ai_settings_stt_engine_valid CHECK (stt_engine IN ('browser', 'gemini'));

-- migrate:down

ALTER TABLE learn_ai_settings
  DROP CONSTRAINT IF EXISTS learn_ai_settings_stt_engine_valid,
  DROP CONSTRAINT IF EXISTS learn_ai_settings_tts_engine_valid,
  DROP COLUMN IF EXISTS stt_model,
  DROP COLUMN IF EXISTS stt_engine,
  DROP COLUMN IF EXISTS tts_voice,
  DROP COLUMN IF EXISTS tts_model,
  DROP COLUMN IF EXISTS tts_engine;
