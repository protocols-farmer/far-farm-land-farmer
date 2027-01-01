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

## 3. Chat — Voice & Video Lounges (right-sidebar sub-rooms inside rooms)

- Currently voice and video calls (`chat.calls.ts`) are **1-to-1 private direct messages between friends only** (`/chat/dm/:roomId`) over WebRTC + Cloudflare TURN — not public chat rooms or private class chat rooms.
- Future addition: multi-participant **Voice** and **Video** lounges inside public Chat rooms and private Learn Class chat rooms, **without** turning text chat into Discord-style multi-text sub-channels:
  - **Layout**: The center stays a single text chat; a compact **Lounges** section lives in the right sidebar alongside the room roster, showing live participants in each lounge with one-click join/leave.
  - **Creation & types**: Room owners and moderators (or class owners) can create **Voice** or **Video (+ screen share)** lounges (e.g. *Study Lounge*, *Live Lecture*, *Office Hours*).
  - **Access control per lounge**: `Open to room members`, `Request to join` (knock / mod approval), or `Allowlist only` (owner/mods pick who can join).
  - **Live moderation**: Mute participant, kick from lounge, lock lounge, and end/delete lounge. Leaving, being kicked, or being banned from the parent room or Learn class immediately revokes lounge access and disconnects the participant in real time.
  - **Media backend**: Backed by an SFU media server (**Cloudflare Realtime SFU** or **LiveKit**) with short-lived server-issued participant tokens so mute/kick/access rules are enforced server-side.

---

## 4. Email — Optional per-event activity emails

- Currently activity notifications (likes, comments, replies, mentions, follows, unread chat messages) are sent as one daily email digest (`email_digest_runs`), alongside real-time in-app bell notifications.
- Future addition: optional per-event email frequency preference (`instant` vs. `daily` digest) for selected high-priority events (e.g. direct mentions or homework grade releases) if members request it.

---

## 5. Auth — Server-enforced explicit Terms acceptance for first-time OAuth signups

- Right now `/register` and `/login` show an inline sign-in-wrap legal notice under the Google/GitHub buttons (plus a client-side checkbox for email/password signup).
- Future addition: true, server-enforced explicit acceptance (plus a `terms_accepted_at` timestamp column on `users` in Postgres) for every new account regardless of whether they started on `/register` or `/login`:
  - **Returning OAuth users** log straight in with zero extra friction.
  - **Brand-new OAuth users** (no existing account yet) are paused in `oauthCallbackController`: store the verified OAuth identity in Redis for ~10 minutes under a single-use token and redirect to `/complete-signup#token=...` (the same fragment-token pattern already used for `/restore-account`).
  - On `/complete-signup`, show their provider email, require an explicit checkbox agreeing to the Terms of service, Acceptable use policy, and Privacy policy, and submit to `POST /api/v1/auth/oauth/complete-signup` to create the account, record `terms_accepted_at`, and issue session cookies.
  - Also pass and validate `acceptTerms: true` on `POST /api/v1/auth/register` so email signups record `terms_accepted_at` consistently.
