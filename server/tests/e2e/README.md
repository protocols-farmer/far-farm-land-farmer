# End-to-end tests

Scripts that drive the **real** API (and, for the browser tests, the real web app), check
the results, and remove everything they created. They are plain TypeScript run directly
by node, with no test framework.

## Before running

1. Local Postgres (`farmer_db`) and local Redis are running, and migrations are applied (`pnpm db:migrate`).
2. Start a **test** API on port 5055, from `server/`. `NODE_ENV=test` prints emails instead of sending them:

   ```bash
   NODE_ENV=test PORT=5055 \
   CLIENT_URL=http://localhost:3055 ALLOWED_ORIGINS=http://localhost:3055 \
   API_PUBLIC_URL=http://localhost:5055 \
   node --env-file=.env src/server.ts > /tmp/ffl-api.log 2>&1 &
   ```

   For `email-e2e.ts`, also pass `RESEND_WEBHOOK_SECRET=whsec_<random base64>`,
   `EMAIL_OUTBOX_INTERVAL_SECONDS=3600` (so only the test runs the email sender) and an
   `EMAIL_DIGEST_HOUR_UTC` later than the current UTC hour (so the API doesn't run its own
   digests: the test refuses to start while `email_digest_runs` has rows).
3. Clear old login rate limits: `node --env-file=.env tests/e2e/clear-login-rl.ts`

## Run a suite (from `server/`)

```bash
NODE_ENV=test node --env-file=.env tests/e2e/admin-e2e.ts
```

| Script | Checks | What it covers |
|---|---|---|
| `admin-e2e.ts` | 128 | admin area: dashboard, users, roles, sanctions, content removal, action log |
| `reports-appeals-e2e.ts` | 85 | reports on content and users, appeals |
| `site-settings-e2e.ts` | 53 | maintenance mode, registrations, announcement banner |
| `issues-e2e.ts` | 61 | issue reports with attachments (uses Cloudinary) |
| `theme-topweek-e2e.ts` | 33 | saved theme, Top of the week |
| `email-e2e.ts` | 81 | preferences, unsubscribe, Resend webhook, update emails, outbox, digests (including unread chat messages and missed calls), opportunity emails |
| `notifications-e2e.ts` | 49 | the bell: grouping, live events, taking an action back, comments / replies / mentions, reading, paging, in-app preferences, moderation notices, 90-day cleanup |
| `calls-e2e.ts` | 38 | calls over the WebSocket: relay settings, ringing on every tab, busy, one tab answers, offer/answer/mute passing, decline, cancel, hang up, closed tab, offline friend, 45 s ring timeout, blocking, call messages in the Chats list, missed calls unread |
| `learn-e2e.ts` | 77 | Learn's library: shelves, uploads (PDF, Word, text, Markdown) on Cloudinary as private files, reading pages, search inside documents, notes, editable copies, share links, limits, file cleanup |
| `learn-ai-e2e.ts` | 96 | Learn's AI tutor with the built-in test AI, on members' own keys: saving keys (checked first, encrypted, never sent back; a wrong key or no credit refused), removing them, the default AI and models, each chat's own model, chats, the documents a chat reads, the streamed answer and what it reads (pages around, selection, picture, matching pages, history), failures explained in plain words, declines, stopping, no limits, cleanup |
| `learn-classes-e2e.ts` | 108 | Learn's classes (phase 3): class CRUD, private class chat room sync (hidden from lobby, visible in Joined rooms, blocked from manual join/leave/edit/delete/transfer/kick/ban), instant & approval-gated join links, in-app invites & bell notices, class shelf uploads/notes/search, copying from personal library with ref-counted file trash & distinct storage usage, private BYOK AI chats on class docs, immediate access revocation on leave/remove/delete |
| `learn-homework-e2e.ts` | 44 | Learn's homework (phase 4): drafts, publish & immutability trigger, 4 question types (single & multi MCQ, short, long, private file upload), server timer & auto-submit, late window & hard close, manual grading, one-per-submission appeals & resolution, bell notices, file cleanup |
| `learn-ai-grading-e2e.ts` | 44 | Learn's AI grading (phase 5): BYOK guard, class shelf context docs & private teacher reference files, AI Suggest Answer Sheet (Gemini + Claude, draft & published), AI draft grading (MCQ lock, short/long, PDF text, PNG image, unreadable PDF -> needsReview), batch grade-all & approve-all (skipping needsReview + bell notices), showModelAnswersAfterGrading toggle, manual-only appeals, cleanup |
| `learn-audio-e2e.ts` | 25 | Learn's audio (phase 6): audio settings defaults & BYOK Gemini guards, saving TTS/STT models & voices, fallback on key removal, POST /learn/audio/tts (WAV output), POST /learn/audio/stt (WAV/WebM, language hint, non-audio rejection), document page text lookup access control |
| `learn-phase7-e2e.ts` | 27 | Learn's extras (phase 7): shelf woodTone & decoration, book coverStyle & coverColor, atomic slot swaps & cross-shelf moves (personal & class, owner-only guards), shared shelf decoration, Whole-App AI `<app_context>` injection & strict cross-user/unpublished privacy checks |
| `chat-e2e.ts` | 246 | chat over REST and the live WebSocket (connection checks, rooms, messages, typing, reactions, slow mode, permissions, moderation, reports, activity log, polls, files on Cloudinary, voice messages, cleanup), friends (requests, direct messages, blocking), unread counts, mentions and @everyone, mute, owner tools (edit, hand over, delete, ownership passing on account deletion) and the DM list |

`email-e2e.ts` needs extra variables:

```bash
NODE_ENV=test EMAIL_DIGEST_HOUR_UTC=0 TEST_WHSEC=<same whsec as the API> \
API_LOG=/tmp/ffl-api.log node --env-file=.env tests/e2e/email-e2e.ts
```

## Browser tests

They need the web app running against the test API, and Google Chrome at `/usr/bin/google-chrome`. Playwright comes from the server's dev dependencies (`playwright-core`).

```bash
cd client && NEXT_PUBLIC_API_URL=http://localhost:5055/api/v1 ./node_modules/.bin/next dev -p 3055
# then, from server/:
NODE_ENV=test node --env-file=.env tests/e2e/browser-e2e.ts         # 28 checks: home, theme, settings, pages
NODE_ENV=test node --env-file=.env tests/e2e/browser-email-e2e.ts   # 15 checks: unsubscribe page, update email panel
NODE_ENV=test node --env-file=.env tests/e2e/browser-chat-e2e.ts    # 19 checks: chat on the real backend, two people in two browsers
NODE_ENV=test node --env-file=.env tests/e2e/browser-chat-unread-e2e.ts    # 22 checks: unread badges, new-messages line, Chats list, mute, audio, owner tools
NODE_ENV=test node --env-file=.env tests/e2e/browser-notifications-e2e.ts  # 17 checks: live bell count, grouped list, reading, removing, Settings switches
NODE_ENV=test node --env-file=.env tests/e2e/browser-chat-moderation-e2e.ts # 22 checks: reply, edit, search and jump, polls, reports, permissions, timeouts, activity log, slow mode
NODE_ENV=test node --env-file=.env tests/e2e/browser-calls-e2e.ts          # 35 checks: video and voice calls with fake camera/mic: ringing on another page, answer, real picture and sound, mute, camera off, hang up, decline, cancel, call cards, Chats list, call back
NODE_ENV=test node --env-file=.env tests/e2e/browser-chat-voice-e2e.ts      # 23 checks: voice messages with a fake microphone: record, delete, send, play (real Cloudinary MP3), reply, Chats list
NODE_ENV=test node --env-file=.env tests/e2e/browser-learn-e2e.ts          # 41 checks: Learn's library: login gate, first shelf, adding files, PDF drawn with selectable text, Word, search and jump to the page, notes, editable copy, sharing a shelf with another member, phone layout
NODE_ENV=test node --env-file=.env tests/e2e/browser-learn-ai-e2e.ts       # 62 checks: "add your key" with no key, Learn settings (a refused key, saving keys, default AI and models, removing a key), the AI tutor beside a PDF, a chat's model dropdown, streamed Markdown answers with page links, selected text, a picture of the page, stopping, several chats, the documents a chat reads, the Ask AI page, the phone sheet
NODE_ENV=test node --env-file=.env tests/e2e/browser-learn-classes-e2e.ts  # 44 checks: Learn's classes: create, upload, copy from library, search, participant read-only reader + AI tutor, private class chat (Class back link, Joined rooms badge, hidden from All rooms), instant & approval-gated join links, in-app invites, leave, remove, phone layout, delete
NODE_ENV=test node --env-file=.env tests/e2e/browser-learn-homework-e2e.ts # 23 checks: Learn's homework: draft builder (single/multi MCQ, short, timer), publish lock, live countdown, taking & submitting, owner grading with pre-scored MCQs, grade appeal & resolution, phone layout
NODE_ENV=test node --env-file=.env tests/e2e/browser-learn-ai-grading-e2e.ts # 22 checks: Learn's AI grading: BYOK prompt & model picker, Answer sheet (class docs, private ref upload, AI suggest, model-answer toggle), batch AI grade all, needs-review manual approval, Approve all AI drafts, student revealed model answer with zero leaks, phone layout
NODE_ENV=test node --env-file=.env tests/e2e/browser-learn-audio-e2e.ts # 20 checks: Learn's audio: Learn settings Audio card (Browser Free default -> Gemini AI unlock), Voice note upload -> Gemini STT -> Save as note, Document Reader Listen bar (Gemini WAV + Browser Free toggle), AI tutor mic & Listen button, Note editor Dictate button, phone layout
NODE_ENV=test node --env-file=.env tests/e2e/browser-learn-phase7-e2e.ts # 25 checks: Learn's extras: decorated wooden shelf creation, Grid/Bookshelf toggle, book cover customization, slot reorder & HTML5 drag-and-drop (intra-shelf & cross-shelf), decorated shared shelf, class shelf decoration & book cover, Whole-App AI starter prompts & toggle persistence, phone layout
NODE_ENV=test node --env-file=.env tests/e2e/browser-forms-e2e.ts           # 21 checks: profile counters, password strength, comment edit, guides (URL step, sidebar, forms), project journey, post pictures
```

The first compile of a page on the external drive can take several minutes; the scripts use long timeouts.
If Turbopack's PostCSS step times out on the external drive ("Node.js subprocess crashed while evaluating loaders [postcss]"), start the web app with `next dev --webpack -p 3055` instead.

## Live checks (run by hand, on purpose)

- **`mailpit-check.ts`** (7 checks): needs `mailpit` running and the API started with `NODE_ENV=development`. Sends real emails into Mailpit, checks the unsubscribe headers, and clicks one-click unsubscribe.
- **`learn-ai-live.ts`**: for each of your own keys in `.env` (`LEARN_LIVE_TEST_GEMINI_KEY`, `LEARN_LIVE_TEST_CLAUDE_KEY`; the server never reads these), checks the key the way Learn settings does, checks a wrong key is refused, and asks one short question on the default model (or models given on the command line), printing the answer or the plain message a member would see. Run with `NODE_ENV=development` (test mode uses the test AI). Costs a few tokens.
- **`learn-ai-models-check.ts`**: compares Learn's model lists (`src/features/learn/gemini/gemini.models.ts`, `src/features/learn/claude/claude.models.ts`) with the models Google and Anthropic offer your key, and prints what's new and what's gone. Free.
- **`resend-live.ts`** ⚠ **sends real emails through Resend**, to Resend's test inbox `delivered@resend.dev`.
  - Run it with `NODE_ENV=production` and placeholder `https://` values for `CLIENT_URL`, `API_PUBLIC_URL` and `ALLOWED_ORIGINS`, plus `TRUST_PROXY_HOPS=1` and any `whsec_` value for `RESEND_WEBHOOK_SECRET`.
  - It refuses to run if other emails are waiting in the queue, because it would send them too.
  - Reading the sent emails back needs a full-access key, so with a send-only key those 3 checks fail.

## Rules the scripts follow

- Test users are `feadm*@example.com` with the password `Fe-admin-test-2026!x`. They are created at the start and deleted at the end, even when a check fails (`finally`).
- Each script prints `ok` / `FAIL` per check and ends with `N passed, M failed` and a "left over" count, which should be all zeros.
- Stop the test API when you're done; port 5055 must be free for the next run.
