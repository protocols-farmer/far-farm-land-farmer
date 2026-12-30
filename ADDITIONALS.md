# Far Farm Land: future additions (`ADDITIONALS.md`)

*Created 2026-12-30. Backlog of planned future features and optional enhancements to build later — kept separate from `PROJECT_SUMMARY.md` (which documents what is built today).*

---

## 1. Learn AI — Modular per-provider BYOK controls (`/learn/settings`)

Allow power users bringing their own API keys to tune provider-native model behavior while keeping the default 100% identical to today (**Provider default** — nothing extra sent to the SDK).

### Design agreed
- **Settings-only UI**: Lives strictly inside `/learn/settings` under an **"Advanced provider options"** section (shown only for providers where the member has saved a key). Zero extra knobs cluttering Ask AI or Homework pages.
- **Reset to defaults**: Each provider block includes a **Reset to defaults** button (with confirmation dialog when non-default values are set) that clears all overrides back to `{}` (`Provider default`).
- **Provider-native isolation (Rule 1 compliant)**: Each provider owns its own Zod schema, TypeScript type, SDK parameter mapping, and settings sub-component inside its own folder (`learn/gemini/`, `learn/claude/`, `learn/openai/`). No forced lowest-common-denominator abstraction.
- **Database storage**: Add three `jsonb` columns on `learn_ai_settings` — `gemini_options`, `claude_options`, `openai_options` (`NOT NULL DEFAULT '{}'::jsonb`, each with `CHECK (jsonb_typeof(...) = 'object')`). Storing on `learn_ai_settings` (not `learn_ai_keys`) preserves preferences across API key rotations and lets new provider-native parameters be added later without extra migrations.
- **Model-switch safety (no locked dropdowns)**: Keep model dropdowns unlocked everywhere in Ask AI and Homework so users can always switch away from a busy `503` or rate-limited `429` model in one click. If a selected model rejects an override with HTTP `400` specifically about unsupported thinking/sampling parameters, that provider client automatically retries that single call once with `Provider default` (never masking auth `401`, quota `429`, server busy `503`, or timeout errors).

### Per-provider controls to support
1. **Google Gemini (`learn/gemini/`)**:
   - **Thinking mode**: `Provider default` | `Off (budget 0, Gemini 2.5 Flash/Lite)` | `Thinking level (Gemini 3+)` (`minimal` / `low` / `medium` / `high` / `xhigh`) | `Custom token budget (Gemini 2.5)` (e.g. `1024`–`24576`).
   - **Optional sampling controls** (all `Provider default` when unset): `temperature` (`0.0`–`2.0`), `topP` (`0.0`–`1.0`), `maxOutputTokens`.
2. **Anthropic Claude (`learn/claude/`)**:
   - **Thinking mode**: `Provider default` | `Disabled` | `Adaptive` (+ optional `effort`: `default` / `low` / `medium` / `high` / `xhigh` / `max`) | `Enabled with token budget` (`budget_tokens`, min `1024`).
   - **Optional sampling controls** (all `Provider default` when unset): `temperature` (`0.0`–`1.0`, omitted/guarded when thinking is enabled since Anthropic disallows custom temperature with thinking), `max_tokens`.
3. **OpenAI (`learn/openai/`)**:
   - **Reasoning effort**: `Provider default` | `none` | `minimal` | `low` | `medium` | `high` | `xhigh` | `max`.
   - **Optional sampling controls** (all `Provider default` when unset): `temperature` (`0.0`–`2.0`, skipped/retried on reasoning models that reject it), `max_output_tokens`.

---

## 2. Learn — OCR for scanned / image-only PDFs

- Right now `unpdf` extracts embedded text from PDFs, and blank/image-only pages are preserved with `PageMarker` blocks (and flagged `unreadable` / `needsReview` during homework AI extraction and AI grading).
- Future addition: optional OCR pass (local Tesseract or BYOK vision-model page extraction) for scanned PDFs in Library uploads, Class shelves, Homework question extraction, and Student PDF answers.

---

## 3. Chat — Group voice & video calls in rooms

- Direct-message voice/video calls are one-to-one over WebRTC + Cloudflare TURN (`chat.calls.ts`).
- Future addition: multi-participant voice/video calls inside Chat rooms (and private Class chat rooms) backed by a media server (Cloudflare Realtime SFU).

---

## 4. Email — Optional per-event activity emails

- Currently activity notifications (likes, comments, replies, mentions, follows, unread chat messages) are sent as one daily email digest (`email_digest_runs`), alongside real-time in-app bell notifications.
- Future addition: optional per-event email frequency preference (`instant` vs. `daily` digest) for selected high-priority events (e.g. direct mentions or homework grade releases) if members request it.

---

## 5. GitHub cards — Optional server GitHub token

- `GET /api/v1/github/card` currently uses unauthenticated GitHub API requests (60 requests/hr per IP, cached 10 minutes in Redis).
- Future addition: optional `GITHUB_API_TOKEN` in `server/.env` to raise the limit to 5,000 requests/hr once production traffic grows.
