# Far Farm Land: project summary

*Written 2026-12-18, updated 2026-12-31. What has been built, how, and the rules it follows. Meant to let a new
person (or a new AI session) understand the project without rereading every file.*

Far Farm Land is a knowledge-sharing community and learning platform ("social media for brains" — "Far Farm Land" is simply the brand name, not a farming site). People share what they build and learn (projects, guides, blogs, articles, discussions), study together in libraries and classes with a BYOK AI tutor, follow each other, chat and call, find opportunities (jobs and contracts), and read official app updates. Staff moderate it through an admin area.

Everything runs locally for now. There is no production deployment yet.

**Contents:**
1. Coding rules
2. Technology
3. Code map
4. How login works
5. Roles and permissions
6. Features
7. API endpoints
8. Database tables
9. Shared rules (limits, maintenance, errors, background jobs)
10. Testing
11. Running it locally
12. What waits for a domain
13. What's next
14. **Decisions and why** (read this before changing how something works)
15. **Potential future changes** (what to check if something breaks)

---

## 1. Coding rules

### Backend (`server/`): two rules applied to every line

**Rule 1: no DRY for logic.**
- No helpers, wrappers or utils that hold *logic*: no `logError`, `safeAwait`, `withTryCatch`, `handleError`.
- Code is verbose, step by step, with clear names. When two places need the same code, it is written out in full in both.
- No clever one-liners, chained ternaries, or `reduce`/`flatMap` tricks.
- Shared *data* is fine: settings in `config/env.ts`, constants, types, lists of allowed values.
- The test: if it **does** something, don't share it. If it only **holds** something, sharing is fine.

**Rule 2: every place that can fail is wrapped, and every error is logged exactly as it is.**
- Every risky line has a try/catch in the **same function**. Risky means any `await`, `JSON.parse`, `new URL`, crypto, argon2, jwt, fs, or parsing outside data. One try/catch may cover one connected block, such as a whole transaction.
- Every catch logs the whole error:
  `process.stderr.write(`[TAG] what was happening (ids): ${inspect(err, { depth: null })}\n`)`
  (`inspect` comes from `node:util`.) Never only `err.message`, never a sentence without the error, and never an empty catch. The one exception: a secret value is replaced with `[REDACTED]`.
- Behaviour doesn't change: if the error was thrown before, it is logged and thrown again.
- Optional background work (caches, background emails) may log and carry on.
- Raw errors go only to the logs. People see friendly, plain sentences.

**Consistency:** every feature is built the same way:
- Files per feature in `server/src/features/<feature>/`: `*.routes.ts`, `*.controller.ts`, `*.service.ts`, `*.schema.ts` (zod), `*.types.ts`. Big features split further (`admin.users.service.ts`, `updates.email.service.ts`, …).
- **Services** run the SQL and return **result unions**: `{ outcome: "updated", … } | { outcome: "not_found" } | { outcome: "forbidden" }`.
- **Controllers** check the input with zod, apply rate limits, call the service, and turn each outcome into one status code and one friendly message.
- Errors are sent as `{ error: { code: "SOME_CODE", message: "Friendly sentence.", fields? } }`. Field errors from zod go in `fields`.
- SQL is raw, through `pg`, with transactions wherever several writes must succeed together, and row locks (`FOR UPDATE`) where two requests could race.
- Before reporting, every change is reread for rule violations, including older code it touched.

**Pattern, not an exact copy:** existing features are a *pattern*, not a template. When a new feature needs the standard tool (multipart uploads, a real HTML sanitizer, a new dependency), use it without asking. Ask only about real **product** decisions.

### Frontend (`client/`)
- The backend rules don't apply here. The rule is **consistency with the existing code**.
- One `lib/features/<feature>/<feature>Queries.ts` per feature, holding TanStack Query hooks and query keys.
- Every request goes through `apiRequest` / `apiUpload` in `lib/api/client.ts`.
- Toasts show `getErrorMessage(err, fallback)`.
- Updates are optimistic, with rollback, where it matters.
- Shared helpers are normal here.
- Lint rules: no setState inside an effect, and no writing to refs during render.

### Product and process rules agreed along the way
- **Mocks:** replace them one feature at a time, and delete only the mocks that **get in the way** of the feature being connected. Mock UI for future features stays.
- **`NODE_ENV` decides everything about local versus production.** There are no separate driver flags. A service runs locally only if a real local version exists (Postgres, Redis, Mailpit); Cloudinary, Google and GitHub stay real in development.
- **Honesty in the UI:** no fake fallbacks. "Top of the week" never fills up with all-time posts, and the version label never shows an invented version.
- **Content survives account deletion:** posts and comments stay and show "Deleted user" (the author column is set to NULL). Personal data, likes, saves and follows are removed.
- **No hacks:** no polling stand-ins for notifications; WebSockets come first.
- Never commit (this isn't a git repo). Never print secrets from `.env`. The database is `farmer_db`.

---

## 2. Technology

| Layer | Tools |
|---|---|
| **Server** | Node 26 running TypeScript directly (no build step in development), Express 5, `pg` (raw SQL), PostgreSQL, zod 4, multer, sanitize-html, remarkable, argon2, jose (JWT), helmet, cors, cookie-parser, `@google/genai`, `@anthropic-ai/sdk`, `openai`, `unpdf`, `mammoth` |
| **Cache / limits** | Redis: local Redis 8 in development and tests (`ioredis`), **Upstash** in production (`@upstash/redis`) |
| **Images** | Cloudinary (public images + private raw Learn documents, homework uploads, and grading references) |
| **Email** | development: **Mailpit** (`~/.local/bin/mailpit`, inbox at http://localhost:8025) · tests: printed to the console · production: **Resend** |
| **Client** | Next 16 (App Router), React 19, TanStack Query 5, react-hook-form + zod, Tailwind 4, shadcn/ui, Tiptap 3 (+ subscript, superscript, `@tiptap/extension-mathematics` + KaTeX, custom `PageMarker` node), `react-pdf` + `pdfjs-dist`, DOMPurify + remarkable, react-hot-toast, next-themes, date-fns, Zustand (small client-only state). Server data is always TanStack Query; there is no Redux. |
| **Live connection** | `ws` WebSockets at `/api/v1/chat/ws` (chat); Redis publish/subscribe passes events between server copies |
| **Package manager** | pnpm |

---

## 3. Code map

```
far-farm-land/
├─ PROJECT_SUMMARY.md
├─ ADDITIONALS.md                planned future features & enhancements (not built yet)
├─ server/
│  ├─ .env / .env.example        every setting, documented; validated at boot by src/config/env.ts
│  ├─ migrations/                numbered SQL files (-- migrate:up / -- migrate:down)
│  ├─ scripts/                   migrate.ts, reset-db.ts, reset-redis.ts, seed-fake-data.ts
│  ├─ tests/e2e/                 end-to-end test scripts + README (how to run each one)
│  └─ src/
│     ├─ server.ts               boot: checks Redis, Cloudinary and Mailpit; starts timers; clean shutdown
│     ├─ app.ts                  middleware order: trust proxy → request id → helmet → cors → origin check
│     │                          → raw body for the Resend webhook → json → cookies → health → rate limit → /api/v1
│     ├─ config/env.ts           every environment variable read + validated (missing ones listed at boot)
│     ├─ db/                     psql.ts (pool), redis.ts (local or Upstash), cloudinary.ts
│     └─ features/
│        ├─ api.routes.ts        mounts every router (after the maintenance-mode guard)
│        ├─ auth  profile  follows  posts (+ guide/, journey/)  comments  github
│        ├─ opportunities  updates  reports  appeals  issues  site  health
│        ├─ chat                 rooms, messages, moderation, activity log (REST) + chat.socket.ts (WebSocket),
│        │                       chat.events.ts (Redis publish/subscribe + who is online), chat.cleanup.ts
│        ├─ friends              requests, friends list, blocking; accepting opens the direct message room
│        ├─ notifications        the bell: notify / withdraw / notice functions the features call, list,
│        │                       read, preferences, 90-day cleanup; pushed live through chat.events.ts
│        ├─ email                email.service (drivers), topics (preferences, unsubscribe),
│        │                       outbox (background sender), digests (daily emails)
│        ├─ learn                library, learn.pages.ts (page markers & chunking), gemini/, claude/, openai/,
│        │                       AI tutor & whole-app context, classes, homework, AI grading, audio (TTS/STT), file cleanup
│        └─ admin                dashboard, users, content, reports, appeals, settings, issues, cleanup
└─ client/
   └─ src/
      ├─ app/(auth)/             login, register, verify-email, forgot/reset-password, restore-account
      ├─ app/(chat)/             chat: lobby, rooms (/chat/pub/:id), direct messages (/chat/dm/:id)
      ├─ app/(learn)/            Learn mini-app: library (/learn), reader, Ask AI, classes, homework,
      │                          settings, read-only share links (/learn/shared/:token)
      ├─ app/(main)/             home, posts, opportunities, updates, profile, settings, liked, saved,
      │                          admin, appeals, report-issue, unsubscribe, notifications,
      │                          about, contact, privacy, terms, aup, security
      ├─ styles/bookshelf.css    dedicated CSS variables & textures for wooden shelves and book covers
      ├─ components/layouts/pages/<feature>/   the screens
      ├─ components/shared/      shared pieces (Page, PageHeader, EmptyState, MaintenanceGuard, TurnstileWidget, banners…,
      │                          editor/contentExtensions.ts + editor/PageMarker.ts)
      ├─ components/ui/          shadcn/ui
      └─ lib/
         ├─ api/client.ts        apiRequest / apiUpload / getErrorMessage / isApiError
         ├─ stores/              Zustand, client-only state: uiStore.ts (auth popup, resend countdown),
         │                       chatStore.ts (open room: roster, who's online/typing, reply/edit, jump-to)
         └─ features/<feature>/  <feature>Queries.ts: TanStack Query hooks on the real API. Chat and the bell
                                 (chatQueries.ts, notificationsQueries.ts) are kept live by the tab's one
                                 WebSocket (chatSocket.ts + hooks/useChatWebSocket.ts writes into the caches).
                                 No mock server is left; the user comes from useMe().
```

---

## 4. How login works

- **Two cookies**, both httpOnly:
  - `__Host-ffl_at`: the **access token**, a short-lived JWT (jose) holding the user's role and session id;
  - `__Secure-ffl_rt`: the **refresh token**, sent only to `/api/v1/auth` (its cookie path).
- **Refresh rotation:**
  - Each login starts a **session** (a "family" of refresh tokens). Every refresh replaces the token.
  - If an old token is used again after a short grace period (`REFRESH_REUSE_GRACE_SECONDS`), the whole session is cancelled, because the token was probably stolen.
  - Sessions also have a maximum length (`REFRESH_SESSION_MAX_DAYS`).
- **Sessions page:** a person can see their sessions, end one, or log out everywhere.
- **Middleware:**
  - `requireAuth` (logged in, account active, not banned, token not revoked);
  - `requireVerifiedEmail`;
  - `optionalAuth` (for public pages that show more to logged-in people);
  - `requireAdmin`;
  - `limitAdminWrites`;
  - `blockWritesDuringMaintenance`.
- **Passwords:**
  - argon2 hashing;
  - a check against leaked passwords ("Have I Been Pwned"; if it times out, the password is let through);
  - changing the password cancels older sessions.
- **Codes and tokens are stored as hashes:** email codes as HMACs (`OTP_HMAC_SECRET`), reset tokens hashed, never in plain text.
- **Google and GitHub login:**
  - an OAuth state cookie protects the login flow;
  - accounts are linked by provider user id;
  - connecting and disconnecting are allowed as long as you can't lock yourself out;
  - `/login` and `/register` display a concise Terms & Privacy notice directly beneath the Google/GitHub buttons (`SocialLogin` `showLegalNotice`).
- **Bot protection (Cloudflare Turnstile):**
  - `auth.turnstile.service.ts` verifies single-use Turnstile tokens against Cloudflare's `siteverify` endpoint on `POST /auth/register` and `POST /auth/password/forgot` (after IP rate limits, before per-email limits/cooldowns, Argon2 hashing, or email sends).
  - Controlled by `TURNSTILE_SECRET_KEY` (server) and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (`TurnstileWidget.tsx`, client): optional/skippable in development (or tested with Cloudflare's official localhost dummy keys), strictly required in `NODE_ENV=production` with dummy keys refused at boot.
  - Does not interfere with Google/GitHub OAuth or logged-in actions.
- **Account deletion:** a grace period (`deletion_requested_at` / `delete_after`) lets you restore the account by logging in. An hourly clean-up deletes it after that.
- **Bans and suspensions** (`user_sanctions`) take effect at once; a banned person can appeal.

---

## 5. Roles and permissions

Roles: `user` → `content_creator` → `developer_admin` → `developer_super_admin`.

| Action | Who |
|---|---|
| Post and email app updates | content_creator, developer_admin, developer_super_admin |
| Edit or delete **anyone's** update | developer_admin, developer_super_admin |
| Publish opportunities without review | content_creator, developer_admin, developer_super_admin |
| Review opportunities (approve, reject, reports) | developer_admin, developer_super_admin |
| Edit anyone's post or opportunity | developer_super_admin only |
| Delete anyone's post, comment or opportunity | developer_admin (members, creators, own), developer_super_admin (anyone) |
| Admin area | developer_admin, developer_super_admin |
| Suspend, ban or log out others | developer_admin: members and creators only; super admin: also developer_admin |
| Change roles | super admin only. Can grant user, content_creator or developer_admin. Making someone a super admin is done in the database on purpose; nobody changes their own role. |

The role lists live as constants in each feature's `*.types.ts` (`ADMIN_ROLES`, `ROLES_THAT_POST_UPDATES`, …).

---

## 6. Features (backend + frontend, tested)

### Accounts and security
- Sign-up, login and logout, logging out everywhere, and the list of sessions.
- Email verification by code; forgot and reset password.
- Cloudflare Turnstile bot verification on `/register` and `/forgot-password` (`auth.turnstile.service.ts` + `TurnstileWidget.tsx`).
- Google and GitHub login, connect and disconnect.
- Changing your email (with a confirmation code to the new address).
- Account deletion with a grace period, and restoring the account.

### Profiles and following
- Public profiles at `/profile/:username` (API `/profile/u/:username`): title, bio, location, links, follower/following/post counts, avatar and banner (Cloudinary).
- Follow and unfollow, with follower and following lists.
- Reporting a user.
- **Personal theme** saved on the account. New accounts start in **dark** mode, and the theme follows you to other devices.

### Posts
- Categories: Project, Guide, Blog, Article, Resource, Showcase, Discussion.
- Drafts and publishing, tags, gallery images and images inside the content.
- Content is sanitized on the server (sanitize-html) and shown with DOMPurify.
- **Guides** have **steps** (ordered), and each step has **sections** (text, video, image).
- **Projects** have a **journey**: versioned timeline entries.
- Likes, saves, shares (per platform), views, comments count, full-text search (`search_vector`) and tag filters.
- **GitHub cards:** a project's GitHub link shows live repository or profile stats, cached for 10 minutes.
- **Top of the week** (`GET /posts/top-week`):
  - covers the last 7 days; a like counts 1, a save 2, a comment 3;
  - the author's own activity doesn't count;
  - shows at most 5 posts, with no filler;
  - when nothing happened, it shows an empty message instead;
  - the result is cached briefly in Redis.

### Comments
- Comments with nested replies (with a depth limit), editing, deleting (kept as "deleted" when it has replies), likes, @mentions (`comment_mentions`) and reports.

### Opportunities (jobs, contracts…)
- Full job posts: company, logo, location, employment type, work mode, salary range, responsibilities, qualifications, apply link or email, and a closing date.
- Moderation queue: **pending → published / rejected** (with a reason).
- Creators and admins publish directly.
- Reports can **hold** an opportunity for review.
- Closing, tags, filters and search.
- The poster gets an email when it's approved or taken down.

### App updates
- Official updates: App update, Marketing or Community, with an optional version.
- The header shows the real latest version.
- Can be **emailed once to subscribers** (see Email).

### Reports, appeals and issues
- **Reports** on posts, comments, users and opportunities (`content_reports`, `opportunity_reports`), grouped per target for staff.
- **Appeals:** a banned or suspended person checks their status and appeals; staff approve or reject.
- **Issue reports:** "report a problem" with type, severity, steps to reproduce and attachments (images or text files). Staff reply and change the status; the reporter sees "my reports".

### Admin area (8 phases, all connected)
- **Dashboard**, and an **action log** (`moderation_actions`) of everything moderators do. The log keeps the moderator's name even if their account is later deleted.
- **Users:** search and details; suspend, ban and unban; log someone out everywhere; change roles.
- **Content:** remove and restore posts, comments, opportunities and updates, with a reason. Too many reports can remove something automatically (`removed_automatically`).
- **Reports, appeals and issue reports** queues.
- **Site settings:**
  - **maintenance mode**: the site stays readable, and writes are refused except from admins and a short list of exceptions;
  - **registrations open or closed**;
  - a site-wide **announcement banner** with a tone, a link and an end date.
- Admin writes have their own rate limit.

### Email (finished 2026-12-18; everything except chat)
- **Always sent**, with no opt-out: verification codes, password reset, security alerts, moderation decisions, and opportunity approved or taken down.
- **Topics people choose** in Settings (11 switches):
  - *News and offers*, *Platform updates* and *Opportunity alerts*: **off** by default, and turning them on needs a verified email.
  - 8 activity topics, **on** by default: new followers, comments on your posts, replies to your comments, mentions, likes on your posts, likes on your comments, saves of your posts, and **unread chat messages** (direct messages and room messages for you, still unread at digest time, never from muted chats; linked to the conversation).
  - Each change is recorded with its date and where it came from (settings, the unsubscribe page, one-click, a complaint).
- **Opportunity alerts:** one **daily digest**, filtered by job type and work mode (choosing nothing means all). Your own opportunities are left out.
- **Activity:** one **daily digest** per person. Only the sections they keep on appear, and nothing is sent on a quiet day.
- Digests run once a day after `EMAIL_DIGEST_HOUR_UTC`. `email_digest_runs` remembers how far each digest got, so nothing is sent twice or missed.
- **Campaigns:** an update is emailed once to the topic's subscribers.
  - App update goes to Platform updates; Marketing and Community go to News and offers.
  - No approval step: the senders are staff.
  - The update page has an **"Email subscribers"** panel with a count, a confirmation and live delivery numbers.
  - The edit form has **"Send me a test email"**, which sends the unsaved draft to yourself.
- **Email queue (`email_outbox`):**
  - emails are queued and a background sender runs every `EMAIL_OUTBOX_INTERVAL_SECONDS`;
  - failed sends are retried, waiting longer each time, up to `EMAIL_OUTBOX_MAX_ATTEMPTS`;
  - each email has a key that stops it being sent twice;
  - rows stuck halfway are recovered;
  - just before sending, each email is checked again: unsubscribed, banned, unverified or a blocked address means it is skipped, with the reason recorded;
  - the person's current name and address are filled into the email at send time.
- **Unsubscribe:**
  - a signed link in every topic email works without logging in, at the `/unsubscribe` page, which asks before changing anything (mail scanners open links);
  - mail apps' **one-click** button is supported (List-Unsubscribe headers).
- **Resend webhook:** signature checked. A permanent bounce blocks that address (`email_suppressions`); a spam complaint turns off all of that person's email.
- **Only the domain is left:** sending through Resend, the webhook and the boot checks are built and tested; §12 lists the settings a domain needs.

### Notifications: the bell (finished 2026-12-20)
- **What rings it:** new followers, likes and saves of your posts, comments on your posts, replies to your comments, @mentions in comments (also ones added by an edit), likes on your comments. Never your own actions. Chat stays out of the bell (it has its own unread counts).
- **Moderation notices**, always shown: your post, comment, opportunity or update removed (with the reason) or restored, removed after reports, opportunity approved or not approved (with the reason), issue report fixed or dismissed (with the staff reply). They reach people who can't be emailed too.
- **Grouped while unread:** "Jonas and 4 others liked your post". Likes, saves and comments group per post, replies and comment likes per comment, followers together; each mention is its own. Once read, new activity starts a new notification.
- **Taking it back** (unlike, unsave, unfollow, comment unlike) removes the person from the unread notification; with nobody left it disappears.
- Each person hears once per event: a reply to you that also mentions you is just a reply; the post's author hears about replies in their post as comments.
- **Bell** in the header and chat top bar with the unread count (9+), live over the WebSocket (`NOTIFICATION`, `NOTIFICATIONS_READ`, refetched again after a reconnect). No polling.
- **Page** `/notifications`: newest activity first, loaded as you scroll, with the comment's text, mark one read by opening it, mark all as read, remove one.
- **Settings:** "Notifications on the website": one in-app switch per activity type — including all 14 Learn class & homework notice types (all **on** by default; users can opt out individually), next to the email switches.
- Kept **90 days** (hourly cleanup).

### Chat and friends (finished 2026-12-20)
- **Rooms:** anyone with a verified email creates one (fixed categories, names unique ignoring case); everyone can browse and join.
  - **Owner tools:** edit the name, description and category; hand the room to another member (they become a red moderator; the old owner stays one and can then leave); delete it (messages, files, polls and log go with it; members are sent to the lobby). An owner can't leave without handing over first. If an owner's account is deleted for good, the room passes to its longest-standing red moderator (a database trigger), or stays ownerless.
- **Live connection:** one WebSocket per tab at `/api/v1/chat/ws`.
  - Opening it: the Origin must be allowed, the login cookie is checked like every request (signature, revocation), and the email must be verified.
  - A ping every 30 s; the session is checked again every 60 s. Token ran out → closed with 4401, the website refreshes and reconnects. Session ended → 4403. Over 60 frames in 10 s → 4429.
  - The website reconnects with a growing delay and fetches what it missed.
  - Events go through Redis publish/subscribe, so people on different server copies see each other. Who is online is kept in Redis too, expiring after 90 s.
- **Messages:** text up to 2000 characters, replies, edits, reactions (emoji only, 20 kinds per message), polls, `/dice`, files, a typing indicator, search, and history loaded as you scroll.
  - Messages are kept. Deleting wipes the text, files and reactions; when a moderator deletes someone else's message, its text stays in the activity log for 90 days.
  - **Files:** Cloudinary, any type, up to 10 MB each and 10 per message. They're uploaded first and attached when the message is sent; files never sent are removed after 24 h.
- **Unread counts (like phone chat apps), private to each person, no read receipts:**
  - **Direct messages:** a number per conversation (99+ at most), a total on the Friends tab, and a **Chats** list: latest conversation first, with a one-line preview.
  - **Rooms:** only what's for you is counted: `@username`, `@everyone` (room owner and moderators only; plain text from anyone else and in DMs) and replies to your messages. Other new messages show a quiet dot.
  - The **Chat** link (site sidebar, mobile menu, chat top bar) shows unread DMs + room mentions. Friend requests have their own badge.
  - Opening a room shows an **"N new messages"** line where you stopped, with buttons to jump to it or to the first mention. Messages that arrive while you're looking are read straight away; writing in a room also marks it read.
  - **Mute** a room or conversation for 8 hours, a week, or until you unmute: no numbers, only the dot.
  - Live over the WebSocket (`UNREAD_ACTIVITY` goes to every member's open tabs, in any room); worked out again from the database (`last_read_at`, `chat_mentions`) when you come back.
- **Video and audio files** play inside the chat.
- **Voice messages** (DMs and rooms): with an empty box, the Send button becomes a microphone. Recording shows a timer, with Delete and Send; it sends by itself at the 5-minute limit. The recording uploads to Cloudinary (`POST /chat/rooms/:id/voice-messages`), which makes an MP3 copy every browser plays (Safari included). The length is stored (`chat_attachments.voice_duration_ms`), so the player (play/pause, seek bar, 1x/1.5x/2x) shows it without loading the clip. A voice message goes on its own (no text, no other files), can't be edited, and shows as "Voice message" in the Chats list, alerts and replies.
- **Voice and video calls** (between friends, from their conversation: the phone and camera buttons in its header). WebRTC: sound and picture go browser to browser; when networks block that, through **Cloudflare TURN** (the browser tries direct routes first, the relay last). The server (`chat.calls.ts`, over the chat WebSocket) only rings (every tab of the friend, on any page), answers (one tab wins), passes the offer/answer and mic/camera state on, and ends calls: hang up, cancel, decline, 45 s without an answer, friend offline, busy, or the tab in the call closing. Call state lives in Redis, with a "busy" mark per person. Each call is a **call message** in the conversation (`chat_messages.type = 'CALL'`, with `call_kind`, `call_outcome` completed/missed/declined, `call_length_seconds`; sent by the caller): a call card worded for each side ("Missed voice call" / "No answer" / "You declined" / "Video call 3:12") with Call back. It shows in the Chats list like a message, and a missed call counts as unread (list, Chat badge, daily email). `GET /chat/calls/ice-servers` gives the browser the relay with a password made per call by Cloudflare (`TURN_KEY_ID` / `TURN_KEY_API_TOKEN`, required in production; empty elsewhere = Cloudflare's free STUN only). Website: `lib/features/chat/callEngine.ts` (the call), `lib/stores/callStore.ts`, `CallOverlay.tsx` (incoming card, voice panel, full-screen video), mounted for the whole site. Calls are one-to-one (group calls are tracked in `ADDITIONALS.md`). Each live connection handles its frames one at a time, in order (`frameQueue`), so quick messages keep their order.
- **Slow mode** (owner only): off, 5 s, 10 s, 30 s, 1 min or 5 min; moderators aren't limited.
- **Room moderation:** the owner is a red moderator and hands out TIMEOUT, KICK and BAN (yellow moderators). Timeouts last 1 minute to 30 days; timeout, kick and ban need a reason. Members report messages to the room's own moderators, who close them as handled or dismissed. The **activity log** keeps joins and leaves for 30 days, everything else for 90.
- **Friends:** requests (refused or cancelled ones are deleted, so people can ask again), the friends list, blocking (removes the friendship and stops requests both ways, without telling the other person). Accepting opens a **direct message room**; only friends can write in it, and its history stays if they stop being friends.
- **Limits per account:** messages (30 per 30 s, which also counts edits, reactions and commands), rooms created, uploads, reports and friend requests (all in `.env`).

### Learn (a mini app at `/learn`; all 7 of 7 phases finished 2026-12-23, OpenAI + live model sync added 2026-12-26)
Not for schools: anyone makes their own library and their own classes. Full screen like chat, with its own top bar; logged-out visitors get a "Log in" card. Plan: 1 library, 2 AI tutor (Gemini, Claude, or OpenAI, each person picks), 3 classes, 4 homework, 5 AI grading, 6 audio, 7 extras (all completed).
- **Shelves:** a person's own named shelves (100 at most, names unique ignoring case), each with a description; the left column lists them, with a storage bar (500 MB per account).
- **Documents:** PDF, Word (.docx), .txt and .md files (25 MB each, text files 2 MB; 500 documents), and **notes** written in the site's editor. Files go to Cloudinary as **private** files (`resource_type raw`, `type private`); only the API reads them back and streams them, after checking who's asking. Text is taken out when uploading (PDF page by page with `unpdf`, Word with `mammoth`) and kept in `learn_document_pages` for search and, later, for the AI.
- **Reader** (`/learn/doc/:id`): PDFs drawn by `react-pdf` (pages near the screen only, zoom, fit to width, selectable text, immutable byte buffer with `staleTime: Infinity` so `<Document />` never reloads spuriously); Word as its text with "Download the original"; Markdown and notes as formatted text (scrolling across `PageMarker` dividers updates `currentPage` live just like PDFs); plain text as is. The header stacks the full-width title/subtitle above the action buttons row (`Listen`, `AI tutor`, `Edit` / `Make editable`, `Share`, options). The left column lists the shelf's books; the right side is kept for the AI tutor.
- **Search:** Postgres full-text search over every page, plus near matches on titles; each hit shows the page and a highlighted snippet, and opens the document on that page.
- **Editing & Rich Text:** notes are edited in place with a pinned formatting toolbar and pinned bottom status bar (`words` + `X / 100,000 characters`; server HTML limit 300,000 chars). TipTap 3 across Posts, Guides, Opportunities, Learn Notes, and Homework Instructions includes **subscript** (`Ctrl+,`), **superscript** (`Ctrl+.`), **inline & block LaTeX math** rendered with KaTeX (live preview bar + click-to-edit), explicit bold styling (`--prose-bold` on Comfortaa), resettable text color, portaled `BubbleMenu`/`FloatingMenu` (`appendTo={() => document.body}`, `fixed z-50`), full-width tables, and aligned task lists. Learn Notes additionally support explicit atomic **`PageMarker` blocks** (`<div data-type="page-marker" data-page="N"></div>`, auto-renumbered 1..N, toolbar insert button). Turning a PDF into an **editable copy** preserves every page boundary (including blank/image-only pages) with `PageMarker` nodes; `server/src/features/learn/learn.pages.ts` splits strictly along markers when present and falls back to ~3,000-character chunking otherwise. Rename, move to another shelf, delete.
- **Sharing:** a shelf or a single document gets a link (`/learn/shared/:token`, 32 random characters) that other logged-in members open read only. Turning sharing off kills the link; turning it on again makes a new one. Links stop working when the owner is banned or deleting their account.
- **Cleanup:** deleting a document (or a shelf, or an account) moves its file to `learn_file_trash` (a database trigger); an hourly job removes those files from Cloudinary.
- Uploads limited per account (`LEARN_UPLOAD_LIMIT_PER_ACCOUNT` per `LEARN_UPLOAD_LIMIT_WINDOW_SECONDS`); creating things needs a verified email.
- **AI tutor (phase 2):** beside every document (a column on wide screens, a sheet on phones), and on its own page **Ask AI** (`/learn/ai`) for general chats.
  - **Bring your own key, for everything:** the app has no AI key. Each member adds their own Gemini, Claude, and/or OpenAI key in **Learn settings** (`/learn/settings`, in Learn's top bar). Key inputs use cross-browser `type="password"` / `type="text"` with a Show/Hide toggle and password-manager ignore attributes. A key is checked with its AI before it's saved (a wrong key, or a Claude account without credit, is refused with the AI's reason in plain words; refreshing models skips Claude's billable probe), stored encrypted (AES-256-GCM with `LEARN_AI_KEY_SECRET`, bound to the member and the AI) and never sent back: only its last 4 characters show. With no key the tutor shows "Add your AI key". No daily limit: the member's own AI plan limits them.
  - **Live per-key model syncing (no stale hardcoded lists):** each AI has its own folder sharing nothing: `server/src/features/learn/gemini/`, `server/src/features/learn/claude/`, and `server/src/features/learn/openai/`; `learn.ai.providers.ts` picks which to call. Saving a key or clicking **Refresh models** (`POST /learn/ai/keys/:provider/refresh`) queries that provider's live Models API and caches the key's filtered `chat`, `tts`, and `stt` models in `learn_ai_keys.synced_models` (excluding embeddings, image/video/music, robotics, and realtime `-live` duplex endpoints). In settings a member picks the default AI and default model for each; every chat, settings card, and homework AI tool uses a searchable `ModelPicker` popover grouped by configured provider. A model no longer available falls back to the synced default. All three providers sanitize conversation history (merging/stripping invalid consecutive turns so Claude never hits HTTP 400), and Claude guards beta/effort options for any newly synced model. Under `NODE_ENV=test` a built-in test AI answers instead (no network), like emails are printed.
  - **What the AI reads with a question:** **strict page context** — on an open document, defaults strictly to only the single page currently in view (`Page N of M`, updated live on scroll for both PDFs and page-marked notes), or an explicit user-chosen page range (up to 20 pages, quick presets, persisted as `page_number`..`page_to`). Also sends selected text, a picture (of the PDF page, uploaded, or pasted; up to 4 MB, not kept), the last 20 messages, and up to 5 additional documents chosen via a collapsible **shelf → document** picker (`0/5`, matched via Postgres full-text search). The cached base system prompt (`LEARN_AI_SYSTEM_PROMPT`) includes the Far Farm Land feature & clickable route map (explicitly clarifying Far Farm Land is a knowledge-sharing community, not a farming site). Everything goes in tags the AI is told never to take orders from. About 60,000 characters at most.
  - **Answers stream** word by word (server-sent events over a multipart POST), are shown as Markdown, list the pages they read (`Read: Title pN` clickable links, with the `Listen` button stacked cleanly on its own row below), and keep what arrived on Stop. Every error across all of Learn renders inline via `<LearnInlineError />` (zero `toast.error` calls in Learn); failed AI answers persist `error_message` inline and are excluded from future history turns.
  - **Chats** are kept per document (several, pick one or start a new one) or general; named after their first question; rename, delete. A document's chats go when it goes. No limit on chats or messages.
- **Classes (phase 3):** anyone with a verified email can create a class (`/learn/classes`, up to 50 owned, 200 members per class). Each class automatically gets one private **class shelf** (`learn_shelves.class_id`, owner-only uploads/notes/edits/deletes + instant "Add from my library" with a collapsible shelf → document picker sharing Cloudinary blobs via a ref-counted `learn_documents_trash_file()` trigger and distinct-file storage quota) and one **private chat room** inside Chat (`chat_rooms.is_private = true`, `learn_class_id`, hidden from All rooms, visible in Joined rooms with a `Class · Private` label, opened via `/chat/pub/:roomId` with a "Class" back link, membership synced transactionally with class membership, blocked from direct chat join/leave/edit/delete/transfer/kick/ban). Members join by secret **join link** (`/learn/classes/join/:token`, instant by default or owner-toggled approval gate with replace-link confirmation and bell notices) or **in-app invite** by username (bell notice, accept/decline/cancel, block check). Class **Members** has 4 tabs for owners — **Members**, **Pending**, **Banned** (with ban reason & unban), and **History** (owner-only 90-day audit log `learn_class_history` covering members, invites, requests, kicks, bans, and join-link/class changes, pruned hourly). Deleting a class or revoking access renders a clear "Class no longer available" state on class pages, homework links, and join links. Participants read all class documents read-only in `/learn/doc/:id` with their own private BYOK AI tutor; leaving, kicking, or banning immediately revokes class, chat, document, and AI access, and all 10 class/membership events fire real-time bell notices (toggleable in Settings).
- **Homework (phase 4):** lives under each class's **Homework** tab (`/learn/classes/:classId/homework/:homeworkId`) with dedicated role workspaces: **6 tabs for teachers** (`Drafts`, `Published`, `Ungraded`, `Graded`, `Released`, `Appeals`) and **4 tabs for students** (`Pending`, `Submitted`, `Graded`, `Appeals`).
  - **Draft builder (`Build manually` | `Import from file (AI)`) & immutability:** The Settings card (`Title`, rich TipTap `Instructions`, optional `Due date`, `Late close date`, server-side `Time limit` auto-submitted lazily + 60 s sweep, and optional **Question sheet** file `question_file_*`) stays always visible above the Questions section. Directly on the Questions header sits a two-tab switcher: **Build manually** (4 question types: single/multi **multiple choice** auto-scored on submission, **short answer**, **long answer**, and **file upload** with an **Allow multiple files** toggle defaulting OFF = 1 file or ON = `2–5` files defaulting to `2` in `learn_homework_questions.max_files`; 2-decimal `numeric(7,2)` question points `0.01–1000` and `numeric(8,2)` aggregate submission/appeal scores up to `100,000.00`; Markdown, fenced code blocks, and `$LaTeX$` KaTeX with live Preview — using `md.renderInline` for inline MCQ options & short answers so standalone code symbols like `*`, `-`, `+`, `#`, `>` render literally; live `Total: X pts` badge at top and bottom; saving, reordering, or publishing a draft updates surviving question rows in place so per-question rubrics are preserved) or **Import from file (AI)** (`POST .../ai/extract-questions`, draft-only BYOK extraction from PDF/DOCX/TXT/MD/code that populates structured questions, sanitized HTML `Instructions`, and `Time limit` when empty, supporting `Replace` with confirmation dialog or `Append`, switching back to `Build manually` for teacher review before saving). While taking homework, students get a matching bottom Submit bar with live answered count, countdown timer, and an inline red scrollable **Unanswered questions** jump list, with transactional `FOR UPDATE` answer saves and flush-before-submit error guards. Once **published**, questions (and `max_files`) are immutable (API + PostgreSQL trigger), while updating `dueAt`/`closesAt` recalculates `expires_at` on active pending attempts.
  - **Multi-file & safe source-code uploads:** Student answers store attached files in the normalized child table `learn_homework_answer_files` (with `AFTER DELETE` Cloudinary trash trigger) and support PDFs, Word `.docx`, images (PNG/JPEG/WebP up to 25 MB), and safe source-code/text/Markdown files (`.ts`, `.py`, `.c`, `.cpp`, `.java`, `.rs`, `.go`, `.sql`, `.json`, `.csv`, etc. up to 2 MB) validated by `learn.homework.files.ts` (magic bytes, strict UTF-8, NUL-byte rejection, normalized `text/plain`, served with `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`). Students can select multiple files at once up to `max_files` and remove individual files before submitting.
  - **Private grading, explicit release & multi-round appeals:** Teacher grades save privately to `graded` (completely hidden from students, who still see `Submitted`). Releasing and appeal-access choices live exclusively on the **Graded** tab (`Go to Graded tab`), where `Allow appeal` / `Allow re-appeal` and `Allow appeals` default **OFF** (`can_appeal` defaults `false` in PostgreSQL, Zod schemas, and UI) so teachers opt in explicitly when clicking **Release** or **Release all** (notifying students via `LEARN_HOMEWORK_GRADED`). On both the class **Released** tab and each homework's **Submissions** view, teachers can toggle appeal access per submission or in bulk (**Allow all appeals** / **Close all appeals** via `PATCH .../homeworks/appeal-access` and `PATCH .../homeworks/:homeworkId/appeal-access`), pushing live `LEARN_SYNC` updates to affected students. Students can submit appeals tracked in `learn_homework_appeals`: teachers review them in the single **Appeals** tab and either **Approve** (moves submission back to `Ungraded` / `Submitted` with `Appeal approved · Re-grading` indicator) or **Not approved** (with comment and optional `allowReappeal` close).
  - **Hybrid live sync (`LEARN_SYNC`):** HTTP stays the single source of truth while all cross-user Learn Class, Class Shelf, and Homework mutations (including invites/cancels, joins/kicks/bans, homework submit/auto-submit, publish/update/delete, grade release, appeal decisions, `Allow appeal` toggles, and `showModelAnswersAfterGrading`) emit a lightweight `LEARN_SYNC` WebSocket nudge over `/api/v1/chat/ws` so open tabs refetch mounted queries automatically without reloading (even when bell notifications are muted in Settings).
- **AI grading (phase 5):** runs strictly on the class owner's own Gemini/Claude/OpenAI key (BYOK, separate `learn/gemini/`, `learn/claude/`, and `learn/openai/` JSON generation code, searchable `ModelPicker`, test AI under `NODE_ENV=test`) and **requires a Marking Scheme** (private reference file with extracted text, grading notes, or written rubrics — otherwise manual grading only, returning `422 NO_MARKING_SCHEME`).
  - **Marking Scheme (Teacher Answer Sheet):** always visible as a tab in both draft and published views (`learn_homework_rubrics` + `learn_homework_reference_files`, up to 5 private teacher-only files: PDF/DOCX/TXT/MD/code, never shown to students), and linked directly in a compact **Marking scheme** bar inside the submission grading screen so teachers can open uploaded PDFs/notes side-by-side while reviewing. MCQ questions have model answer/explanation only (`gradingCriteria` is hidden in UI and stripped on backend).
  - **AI Suggest Answer Sheet, grading precedence & confirmation safeguards:** Generates editable model answers & grading criteria from the questions, marking scheme files (allocated context budget **first** so large question sheets never starve them), and question sheet (inline error banner positioned directly beneath the button). Scores across manual and AI grading use exact PostgreSQL `numeric(7,2)` / `numeric(8,2)` (up to 2 decimal places — e.g. `0.5`, `0.25`, `3.5`, `11.75` — with hundredths-safe totals and clean trailing-zero-free display). During AI grading, the prompt reads whichever marking scheme is provided (uploaded file, written notes/criteria, or both together — prioritizing explicit written notes/criteria with sound subject judgment if both disagree, without extra `needsReview` noise) and instructs fair partial credit in clean `0.5` / `0.25` increments rather than all-or-nothing. **Clear all fields** clears written rubric fields with a warning popup, and confirmation dialogs guard every mass-reset, overwrite, or file-delete action (`AI draft rubric` overwrite, `AI grade` overwrite, `Reset to AI draft`, `Replace existing questions` on AI import, and deleting uploaded marking scheme / question sheet files). All three AI clients explicitly map `AbortError` / `TimeoutError` / SDK timeouts to a clear `AI_TIMEOUT` message.
  - **Teacher-reviewed AI drafts:** **AI grade** (single) and **AI grade all** (batch) lock MCQ scores deterministically, grade short/long answers, read all extracted text/code/PDF/DOCX files and attached PNG/JPEG/WEBP images across every file on multi-file answers (flagging any unreadable file as `needsReview`). Drafts never auto-publish; **Move AI drafts to Graded** promotes clean drafts to private `graded` (skipping `needsReview`), after which the teacher releases marks explicitly.
  - **Privacy & appeals:** *Show model answers after grading* (off by default) optionally reveals `modelAnswer` after release while keeping `gradingCriteria`, `gradingNotes`, and marking scheme files strictly owner-only. Appeals remain 100% manual (`ai-grade` rejects `appealed` submissions).
- **Audio (phase 6):** Text-to-Speech (Listen) and Speech-to-Text (Voice notes & dictation), always offering **Browser (Free)** (built-in `speechSynthesis` / `SpeechRecognition`, zero API key), **Gemini AI** (via `v1beta`), and **OpenAI** (WAV audio, 13 voices, synced TTS/STT models), using whichever provider keys the member has configured (Claude has no developer TTS/STT API).
  - **Settings** (`/learn/settings`): default Read aloud engine (`browser` / `gemini` / `openai`), synced Gemini and OpenAI TTS models & voices, default STT engine (`browser` / `gemini` / `openai`), and synced Gemini and OpenAI transcription models. Removing the active audio provider's key automatically falls back to `browser`.
  - **Listen (TTS):** collapsible **Listen** bar in `DocumentReader` (reads selection or any page via `GET /learn/documents/:id/pages/:pageNumber`, speed `0.75x–2x`, real playable/downloadable WAV for Gemini or OpenAI via `POST /learn/audio/tts` with PCM-to-WAV wrapping for Gemini preview models), plus a **Listen** button on every AI tutor answer. Both use a 24-entry client-side in-memory LRU cache (`learnAudioApi.ts`) keyed by engine/model/voice/text/document `updatedAt` so replays cost zero AI tokens, with `Generate & listen` → `Listen` / `Pause` / `Resume` / `Stop` / `Regenerate`.
  - **Voice notes & dictation (STT):** **Voice note** modal on personal Library and Class Shelf (owner) with **strict engine isolation** (**Browser (Free)** = live mic dictation only; **Gemini AI** / **OpenAI** = mic recording + audio file upload `.wav`, `.mp3`, `.m4a`, `.webm`, `.ogg`, `.flac`, `.aac` up to 20 MB via `POST /learn/audio/stt`, with zero silent cross-engine fallback), a live **`<MicLevelMeter />`** (elapsed timer + 16-segment `AudioContext`/`AnalyserNode` volume bar + quiet/good/too-loud feedback), a pinned Save footer with a bounded scrollable transcript box (`100,000`-char limit + `<FieldCounter />`), and automatic `Page N` markers when a transcript exceeds 3,000 characters. Also **Dictate** mic buttons inside the Note editor and AI tutor composer.
- **Extras (phase 7):**
  - **Wooden Bookshelf & Book Decoration:** Grid ↔ Bookshelf view toggle on personal Library (`/learn`), Class Shelves (`ClassDetail`), and Shared Shelves (`/learn/shared/:token`, auto-opens in Bookshelf mode when decorated). Shelves support 4 wood tones (`walnut`, `oak`, `mahogany`, `ebony`) and 5 corner decorations (`none`, `cobweb_spider`, `cobweb_left`, `perched_spider`, `ornate`). Books support 3 cover styles (`realistic` calfskin leather with 5 raised spine hubs, brass corners & silk ribbon; `minimal` linen cloth with paper title plate; `artistic` ornate gilded edition with filigree corners & astrolabe watermark), 8 binding swatches (`burgundy`, `forest`, `navy`, `amber`, `plum`, `slate`, `terracotta`, `espresso`), and atomic drag-and-drop / step slot & cross-shelf reordering (`PUT /learn/documents/:documentId/position`, `PUT /learn/classes/:classId/documents/:documentId/position`). All wood and cover colors/textures live exclusively in `client/src/styles/bookshelf.css` via CSS variables (zero inline hex codes in TSX), while all surrounding UI chrome stays 100% consistent with Far Farm Land.
  - **Ask AI & Whole-App Assistant Mode:** `/learn/ai` includes the static Far Farm Land feature/route map in `LEARN_AI_SYSTEM_PROMPT` for every chat plus an opt-in **Whole-app** switch (default **OFF** for **New chat**, or started directly via **Ask about Far Farm Land**, with a sidebar `Whole-app` badge and contextual starter prompts). When enabled on a general chat (`learn_ai_chats.app_context = true`), `learn.ai.appcontext.ts` injects a strictly privacy-isolated `<app_context>` snapshot of the member's shelves, classes, homework, matching accessible document pages, and matching public non-removed/non-banned Posts, Guides, Opportunities, and App Updates with full prompt-injection tag escaping.
- Code: `server/src/features/learn/`, `client/src/app/(learn)/`, `client/src/components/layouts/pages/learn/`, `client/src/lib/features/learn/`, `client/src/styles/bookshelf.css`.

### Other pages, SEO & security headers
- Settings, Liked, Saved and My posts use real data.
- Legal pages updated for the full platform (Community, Chat/Calls, Opportunities, Email digests, Learn + BYOK AI, 3 strictly necessary `httpOnly` cookies with zero tracking/ad cookies, and Cloudflare Turnstile): `/privacy`, `/terms`, `/aup`, `/security`, plus `/about` and `/contact`.
- Full App Router SEO metadata coverage across `(main)`, `(learn)`, `(chat)`, and `(auth)` (dynamic `generateMetadata` on posts, opportunities, updates, and public profiles; `robots: { index: false, follow: false }` on private/logged-in/auth/admin/shared routes), `robots.ts`, `sitemap.ts`, configurable `SITE_URL` (`NEXT_PUBLIC_SITE_URL` in `client/src/lib/utils/url.ts`), and Open Graph image.
- Next.js security headers in `client/next.config.ts` (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(self), microphone=(self), geolocation=()`).
- Health endpoints `/health` and `/health/ready`.
- **Mock clean-up finished:** the notification mock, the mock server and the legacy user bridge are gone; every screen reads the real user (`useMe`).

---

## 7. API endpoints

Every route starts with `/api/v1`. 🔒 = login needed · ✉ = verified email needed · 🛡 = admin.

**auth** `/auth`:
- `POST` `register`, `login`, `refresh`, `logout`, `logout-all`
- `GET` `me`
- `POST` `email/verification/send`, `email/verification/verify`
- `POST` `password/forgot`, `password/reset`, `password/change`
- `POST` `account/delete`, `account/restore`
- `GET` `oauth/:provider/start`, `oauth/:provider/callback`; `POST` `oauth/:provider/link`; `DELETE` `oauth/:provider`
- `POST` `email/change`, `email/change/confirm`; `DELETE` `email/change`
- `GET` `sessions`; `DELETE` `sessions/:sessionId`

**profile** `/profile`:
- `GET` `u/:username`; `POST` `u/:username/reports`
- `PATCH /` (your details)
- `PUT` / `DELETE` `avatar` and `banner`
- `PUT` `theme`

**follows** `/follows`:
- `PUT` / `DELETE` `:userId`
- `GET` `:userId/status`, `:userId/followers`, `:userId/following`

**posts** `/posts`:
- `GET /`, `tags`, `top-week`, `:postId`
- `POST /`; `PATCH` / `DELETE` `:postId`; `POST` `:postId/publish`
- `POST` `content-images`
- `PUT` / `DELETE` `:postId/like` and `:postId/save`
- `POST` `:postId/shares`, `:postId/views`, `:postId/reports`
- guide steps: `GET` / `POST` `:postId/steps`; `GET` / `PATCH` / `DELETE` `:postId/steps/:stepId`; `POST` `…/sections`; `PATCH` / `DELETE` `…/sections/:sectionId`
- journey: `GET` / `POST` `:postId/journey`; `PATCH` / `DELETE` `:postId/journey/:entryId`
- comments: `GET` / `POST` `:postId/comments`

**comments** `/comments`:
- `GET` / `PATCH` / `DELETE` `:commentId`
- `GET` / `POST` `:commentId/replies`
- `PUT` / `DELETE` `:commentId/like`
- `POST` `:commentId/reports`

**opportunities** `/opportunities`:
- `GET /`, `tags`, `:opportunityId`
- `POST /`; `PATCH` / `DELETE` `:opportunityId`
- `POST` `:opportunityId/close`, `approve`, `reject`, `reports`
- `GET` `reports`; `PATCH` `reports/:reportId`

**updates** `/updates`:
- `GET /`, `latest-version`, `:updateId`
- `POST /`; `PATCH` / `DELETE` `:updateId`
- `POST` `email-test`
- `GET` / `POST` `:updateId/email`

**chat** `/chat` (🔒; changes ✉; sending, editing, deleting, reactions, commands and moderation go over the WebSocket):
- `GET` / `POST` `rooms`; `POST` `rooms/dm`; `GET` `rooms/:roomId`
- `GET` `unread`, `conversations`, `calls/ice-servers`; `POST` `rooms/:roomId/read`; `PUT` `rooms/:roomId/mute` (no ✉ needed)
- `PATCH` / `DELETE` `rooms/:roomId`; `POST` `rooms/:roomId/transfer` (owner only)
- `POST` `rooms/:roomId/join`, `rooms/:roomId/leave`; `PATCH` `rooms/:roomId/slow-mode`
- `POST` `rooms/:roomId/attachments`, `rooms/:roomId/voice-messages`; `GET` `rooms/:roomId/messages` (history, or search with `q`)
- `PATCH` `rooms/:roomId/members/:userId/permissions`; `GET` `rooms/:roomId/members/search`
- `GET` `rooms/:roomId/sanctions`, `rooms/:roomId/activity`
- `GET` / `POST` `rooms/:roomId/reports`; `PATCH` `rooms/:roomId/reports/:reportId/status`
- `GET` `polls/:pollId`; `POST` `polls/:pollId/vote`
- WebSocket `chat/ws`

**friends** `/friends` (🔒):
- `GET /`, `pending`, `list`, `requests/received`, `requests/sent`, `blocked`, `block`
- `POST` `request` (✉), `accept/:requestId`, `reject/:requestId`; `DELETE` `requests/:requestId`
- `DELETE` `:userId`; `POST` `block`; `DELETE` `block/:userId`

**notifications** `/notifications` (🔒):
- `GET /` (`?unread=true`, `cursor`, `limit`), `GET unread-count`
- `PATCH` `:id/read`, `read-all`; `DELETE` `:id`
- `GET` / `PATCH` `preferences`

**email** `/email`:
- `GET` / `PATCH` `preferences`
- `GET` / `POST` `unsubscribe`; `POST` `unsubscribe/one-click`
- `POST` `webhooks/resend`

**Other:**
- `GET /github/card`
- `GET /site` (settings for the banners and maintenance)
- appeals: `POST /appeals/status`, `POST /appeals`
- issues: `POST /issue-reports`, `GET /issue-reports/mine`, `GET /issue-reports/:issueId`
- health: `GET /health`, `GET /health/ready`

**learn** `/learn` 🔒 (creating things also needs a verified email):
- shelves: `GET` / `POST` `shelves`; `PATCH` / `DELETE` `shelves/:shelfId`; `POST` `shelves/:shelfId/` `share`, `documents` (multipart file), `notes`
- documents: `GET documents` (`?shelfId=`, `?q=` searches); `GET` / `PATCH` / `DELETE` `documents/:documentId`; `PUT documents/:documentId/position` (atomic slot swap & cross-shelf move); `POST` `documents/:documentId/` `share`, `editable-copy`; `GET documents/:documentId/file` (streams the private file); `GET documents/:documentId/pages/:pageNumber` (clean page text for Listen mode)
- shared links: `GET` `shared/:token`, `shared/:token/documents/:documentId`, `shared/:token/documents/:documentId/file`
- AI tutor: `GET` / `PATCH` `ai/settings` (`provider`, `geminiModel`, `claudeModel`, `openaiModel`, Gemini & OpenAI audio TTS/STT settings); `PUT` / `DELETE` `ai/keys/:provider` (`{ key }`, checked with the AI and synced live before saving); `POST` `ai/keys/:provider/refresh` (re-syncs live filtered `chat`/`tts`/`stt` models); `GET ai/chats` (`?documentId=`, `?scope=general`); `POST ai/chats` (`appContext` optional); `GET` / `PATCH` / `DELETE` `ai/chats/:chatId`; `POST ai/chats/:chatId/messages` (multipart: text, pageNumber, selection, image; answers as an event stream: start, delta, done / error)
- classes: `GET` / `POST` `classes`; `GET` `classes/invites`; `POST` `classes/invites/:inviteId/` `accept`, `decline`; `GET` / `POST` `classes/join/:token`; `GET` / `PATCH` / `DELETE` `classes/:classId`; `GET` `classes/:classId/history` (owner-only 90-day audit log); `POST` `classes/:classId/` `join-link`, `invites`, `requests/:requestId/approve`, `requests/:requestId/decline`, `leave`, `bans`; `DELETE` `classes/:classId/invites/:inviteId`, `classes/:classId/members/:userId`, `classes/:classId/bans/:userId`
- class shelf: `GET` / `POST` `classes/:classId/documents` (`?q=`, multipart upload); `POST` `classes/:classId/notes`, `classes/:classId/documents/copy`; `GET` / `PATCH` / `DELETE` `classes/:classId/documents/:documentId`; `PUT` `classes/:classId/documents/:documentId/position` (owner slot swap)
- homework: `GET` / `POST` `classes/:classId/homeworks`; `GET` `classes/:classId/homeworks/workspace`; `POST` `classes/:classId/homeworks/release-all`; `PATCH` `classes/:classId/homeworks/appeal-access`; `GET` / `PATCH` / `DELETE` `classes/:classId/homeworks/:homeworkId`; `POST` / `DELETE` `classes/:classId/homeworks/:homeworkId/question-file` (and `GET .../question-file/file`); `POST` `classes/:classId/homeworks/:homeworkId/` `publish`, `release-all`, `start`, `submit`, `appeal`; `PATCH` `classes/:classId/homeworks/:homeworkId/appeal-access`; `PUT` `classes/:classId/homeworks/:homeworkId/answers/:questionId`; `POST` `classes/:classId/homeworks/:homeworkId/answers/:questionId/file`; `DELETE` `classes/:classId/homeworks/:homeworkId/answers/:questionId/files/:fileId`; `GET` `classes/:classId/homeworks/:homeworkId/submissions/:submissionId` (and `answers/:questionId/files/:fileId`); `POST` `classes/:classId/homeworks/:homeworkId/submissions/:submissionId/` `grade`, `release`, `appeal-decision`; `PATCH` `classes/:classId/homeworks/:homeworkId/submissions/:submissionId/appeal-access`
- AI grading & extraction: `PUT` `classes/:classId/homeworks/:homeworkId/answer-sheet`; `POST` `classes/:classId/homeworks/:homeworkId/reference-files`; `GET` `classes/:classId/homeworks/:homeworkId/reference-files/:fileId/file`; `DELETE` `classes/:classId/homeworks/:homeworkId/reference-files/:fileId`; `POST` `classes/:classId/homeworks/:homeworkId/ai/` `extract-questions`, `suggest-answer-sheet`, `grade-all`, `approve-all`; `POST` `classes/:classId/homeworks/:homeworkId/submissions/:submissionId/ai-grade`
- audio: `POST` `audio/tts` (Gemini or OpenAI WAV audio); `POST` `audio/stt` (multipart audio clip → transcript via Gemini or OpenAI)

**admin** `/admin` 🛡:
- `GET` `dashboard`, `actions`
- users: `GET` `users`, `users/:userId`; `POST` `users/:userId/` `suspend`, `ban`, `unban`, `logout-all`; `PATCH` `users/:userId/role`
- content: posts, opportunities and updates each have list and detail `GET` routes (comments has list `GET`), plus `POST …/remove` and `POST …/restore`
- reports: `GET` `reports`, `reports/:targetType/:targetId`; `POST` `…/resolve`
- appeals: `GET` `appeals`, `appeals/:appealId`; `POST` `…/approve`, `…/reject`
- settings: `GET` / `PATCH` `settings`
- issue reports: `GET` `issue-reports`, `issue-reports/:issueId`, `…/attachments/:attachmentId`; `PATCH` `issue-reports/:issueId`; `POST` `…/delete`

---

## 8. Database tables (PostgreSQL `farmer_db`)

All ids are uuidv7 unless the table is a link table. Most tables have `created_at` / `updated_at` columns, with triggers that keep `updated_at` current. Rules are enforced with CHECK constraints in the database, not only in code.

**Accounts**

| Table | What it holds (main columns) |
|---|---|
| `users` | email, email_verified_at, username, display_name, bio, title, location, github/x/website urls, avatar/banner (url + Cloudinary public_id), password_hash, password_changed_at, **role**, **status**, banned_until, ban_reason, last_login_at, deletion_requested_at, delete_after, theme_preference |
| `refresh_tokens` | family_id (= a session), token_hash, expires_at, family_expires_at, revoked_at, revoked_reason, replaced_by_id, ip, user_agent |
| `email_verification_codes` | code_hash, sent_to_email, expires_at |
| `password_reset_tokens` | token_hash, expires_at, used_at, requested_ip |
| `email_change_requests` | new_email, code_hash, expires_at |
| `oauth_accounts` | provider, provider_user_id, provider_email, last_used_at |
| `oauth_disconnected_providers` | which providers a person disconnected (stops an automatic re-link) |
| `follows` | follower_id, followee_id |

**Posts**

| Table | What it holds (main columns) |
|---|---|
| `posts` | author_id (NULL = deleted user), category, title, description, content, external_link, github_link, published_at (NULL = draft), tag_names, search_vector, removed_at / removed_by / removal_reason / removed_automatically |
| `post_stats` | likes, saves, shares, views and comments counts (one row per post) |
| `post_images` / `post_content_images` | gallery images / images inside the content (url, public_id, size, position) |
| `tags`, `post_tags` | tag names and their links to posts |
| `post_likes`, `post_saves`, `post_shares` | who did what, and when (shares also record the platform) |
| `guide_steps`, `guide_sections` | a guide's ordered steps, and the sections inside each step |
| `project_journey_entries` | a project's timeline: version, date, title, category, image, link |
| `comments` | post_id, parent_id, depth, body, replies_count, likes_count, edited_at, deleted_at, removal columns |
| `comment_likes`, `comment_mentions` | likes on comments; users @mentioned in a comment |

**Opportunities and updates**

| Table | What it holds (main columns) |
|---|---|
| `opportunities` | poster_id, **status** (pending / published / rejected), company + logo, location, employment_type, work_mode, salary range, summary, description, responsibilities, qualifications, apply_url / apply_email, closes_at, reviewed_by, rejection_reason, held_for_reports_at, search_vector, removal columns |
| `opportunity_tags`, `opportunity_reports` | tags; reports with their status and resolution |
| `app_updates` | author_id, title, content, category, version, published_at, edited_at, removal columns, **emailed_at / emailed_by / emailed_topic / emailed_count** |

**Chat and friends**

| Table | What it holds (main columns) |
|---|---|
| `chat_rooms` | name, description, category, slow_mode_seconds, owner_id, is_direct_message + dm_key (the two friends), is_private + learn_class_id (private class chat room) |
| `chat_members` | room, user, permissions (TIMEOUT / KICK / BAN), text_color, message_count, muted_until (timeout), last_message_at, last_read_at, alerts_muted_until (mute; infinity = until unmuted) |
| `chat_messages` | room, sender, type (TEXT / SYSTEM / POLL / JOIN / CALL), content, reply_to_id, poll_id, call_kind / call_outcome / call_length_seconds, is_deleted, edited_at, mentions_everyone |
| `chat_mentions` | who a message is for (@username, the author replied to): drives room mention counts |
| `chat_reactions`, `chat_attachments` | emoji per person per message; files (Cloudinary id, type, size, voice_duration_ms; message_id empty until sent) |
| `chat_polls`, `chat_poll_votes` | question and options; one vote per person |
| `chat_sanctions`, `chat_reports` | timeouts, kicks and bans with reasons; reported messages and how they were closed |
| `chat_activity` | the room's activity log (kind, actor, target, detail, deleted message text) |
| `friendships`, `user_blocks` | one row per pair (PENDING / ACCEPTED); who blocked whom |
| `notifications` | the bell: recipient, type, group_key (one unread notification per group), post / comment / opportunity it's about, title + body + link (moderation notices), read_at, updated_at (latest activity) |
| `notification_actors` | who is behind a grouped notification (removed when they take it back) |
| `notification_preferences` | (user, type) → enabled; a missing row means on |

**Moderation**

| Table | What it holds (main columns) |
|---|---|
| `user_sanctions` | kind (suspension / ban), reason, ends_at, created_by, lifted_at / lifted_by / lift_reason |
| `user_appeals` | sanction_id, message, status, decided_by, decision_note |
| `content_reports` | target_type, post / comment / reported_user / target ids, reporter, reason, details, status, resolution |
| `moderation_actions` | the action log: actor (id, username and role copied in), action, target, subject user, reason, details |
| `issue_reports`, `issue_report_attachments` | problem reports (type, severity, status, steps, admin notes, reply) and their files |
| `site_settings` | a single row: maintenance on/off and message, registrations open/closed, the announcement banner |

**Email**

| Table | What it holds (main columns) |
|---|---|
| `email_subscriptions` | (user_id, topic) → subscribed, changed_at, changed_via. A missing row means the topic's default. |
| `email_opportunity_filters` | employment_types[], work_modes[] (empty = all) |
| `email_outbox` | the queue: kind, topic, recipient, subject, html, text (with placeholders), dedupe_key, status (pending / sending / sent / failed / skipped), attempts, next_attempt_at, skip_reason, last_error, provider_message_id |
| `email_suppressions` | addresses never emailed again (bounced / complained) |
| `email_digest_runs` | for each digest, how far it has covered (covered_until) |

**Learn**

| Table | What it holds (main columns) |
|---|---|
| `learn_shelves` | personal (`class_id IS NULL`) or class (`class_id`) shelves: name (unique per owner for personal), description, `wood_tone`, `decoration`, `position`, share_token |
| `learn_documents` | kind (pdf / docx / text / markdown / note), title, private Cloudinary file (public_id, name, size, type), page_count, body_html, body_text, `cover_style`, `cover_color`, `shelf_order`, share_token, last_opened_at |
| `learn_document_pages` | each page's text, with a full-text search column |
| `learn_file_trash` | files of deleted documents with no remaining references, waiting for the hourly cleanup |
| `learn_ai_settings` | each member's default AI (`gemini` / `claude` / `openai`), default text models (`gemini_model`, `claude_model`, `openai_model`), and audio preferences (`tts_engine`, `tts_model`, `tts_voice`, `stt_engine`, `stt_model`, `openai_tts_model`, `openai_tts_voice`, `openai_stt_model`) |
| `learn_ai_keys` | each member's own Gemini / Claude / OpenAI key, encrypted, its last 4 characters, plus `synced_models` (jsonb `chat`/`tts`/`stt`) and `models_synced_at` |
| `learn_ai_chats` | AI chats: owner, document (NULL = general), title, own AI and model (NULL = the member's defaults), `app_context` (whole-app assistant mode) |
| `learn_ai_chat_documents` | the other documents a chat reads (at most 5) |
| `learn_ai_messages` | questions (`page_number`, `page_to` for strict range, selection, had_image) and answers (sources, provider, model, status complete / failed / stopped / cut_short, `error_message` shown inline and excluded from AI history, tokens) |
| `learn_classes` | owner_id, name, description, join_token (32-char secret or NULL), join_link_requires_approval |
| `learn_class_members` | (class_id, user_id), role (owner / participant), joined_at |
| `learn_class_invites` | in-app invites (`kind='invite'`) and approval-gated link requests (`kind='request'`), status (pending / accepted / declined) |
| `learn_class_bans` | banned class members (class_id, user_id, banned_by, reason, created_at) |
| `learn_class_history` | owner-only 90-day class audit log (class_id, actor_id, target_user_id, action, details, created_at; pruned hourly) |
| `learn_homeworks` | class homework: title, instructions (TipTap HTML), status (draft / published), due_at, closes_at, time_limit_minutes, show_model_answers_after_grading, grading_notes, question_file_* (with Cloudinary trash trigger), published_at |
| `learn_homework_questions` | ordered questions (mcq / short / long / file), points, options + allow_multiple + correct_option_indices, `max_files` (1..5, default 1, only >1 on file questions); immutable trigger once published |
| `learn_homework_rubrics` | per-question teacher marking scheme: model_answer, grading_criteria (blank for MCQ; editable even after publish) |
| `learn_homework_reference_files` | private teacher-only marking scheme files (PDF/DOCX/TXT/MD/code, extracted_text, Cloudinary trash trigger on delete) |
| `learn_homework_submissions` | per-student attempt: status (pending / submitted / graded / released / appealed), started_at, expires_at, submitted_at, auto_submitted, is_late, late_seconds, total_score, overall_feedback, graded_at, released_at, can_appeal, appeal_regrade_pending, plus owner-only ai_draft_* fields |
| `learn_homework_appeals` | multi-round appeal history per submission (round_number, student_message, previous_score, new_score, decision pending/approved/rejected, teacher_comment, allow_reappeal, decided_by, decided_at) |
| `learn_homework_answers` | per-question saved answer (selected_option_indices / answer_text), points_awarded, feedback, owner-only ai_draft_* fields |
| `learn_homework_answer_files` | normalized child table for student uploaded answer files (up to `max_files` 1..5 per question: file_public_id, file_name, file_size_bytes, file_mime_type, extracted_text; `AFTER DELETE` Cloudinary trash trigger) |

---

## 9. Shared rules (limits, maintenance, errors, background jobs)

- **Rate limits:**
  - Redis fixed windows (`redis.incrementInFixedWindow(key, seconds)`), with keys like `rl:<area>:account:<id>` or `rl:<area>:ip:<ip>`.
  - Over the limit, the API answers **429** with `Retry-After`. If Redis is down, it answers **503** rather than letting everything through.
  - Every limit is a setting in `.env`.
- **Origin check:**
  - Writes from a browser must come from `ALLOWED_ORIGINS`.
  - Requests with no Origin header pass, so mail apps and the Resend webhook work.
- **Maintenance mode:** writes are refused with `MAINTENANCE_MODE`, except for admins and the list `MAINTENANCE_ALLOWED_WRITES` in `site.types.ts` (login, logout, account restore, appeal status check, unsubscribe, the webhook…).
- **Background jobs** (in `server.ts`, never overlapping, stopped cleanly on shutdown):
  - hourly clean-up: expired auth data, finished account deletions, moderation clean-up, old email queue rows, chat (old activity log entries, files never sent), Learn deleted files (`learn_file_trash`), notifications older than 90 days;
  - the Learn homework timer auto-submit sweep, every 60 seconds;
  - the email sender, every few seconds;
  - the digest check, every 10 minutes.
- **Boot checks:** the server refuses to start if a setting is missing or wrong (each one is listed), or if Redis, Cloudinary or (in development) Mailpit can't be reached.
- **Uploads (4-layer limits):** Multer byte limits + magic-byte/UTF-8 checks on the server, PostgreSQL `CHECK` upper bounds on all 6 file-size columns (`chat_attachments` 10 MB, `issue_report_attachments` 8 MB image / 1 MB text, Learn library & homework files 25 MB), client Zod / pre-upload file validation (`guideSchema`, `projectUpdateSchema`, `validateLearnHomeworkFile`, `validateLearnLibraryFile`), and visible format + size hints on every upload UI. Replaced images and deleted files are removed from Cloudinary.

---

## 10. Testing

The tests are in **`server/tests/e2e/`**; its `README.md` explains how to run each one. They're plain TypeScript scripts run directly by node, with no test framework. Each drives the **real** API (and the browser tests drive the real web app), checks the results, and removes everything it created.

**How they run:**
- Start a test API on port 5055 with `NODE_ENV=test`, so emails are printed rather than sent. From `server/`:
  `NODE_ENV=test PORT=5055 CLIENT_URL=http://localhost:3055 ALLOWED_ORIGINS=http://localhost:3055 API_PUBLIC_URL=http://localhost:5055 node --env-file=.env src/server.ts`
- Then run a suite: `NODE_ENV=test node --env-file=.env tests/e2e/<suite>.ts`. Clear old login rate limits first with `tests/e2e/clear-login-rl.ts`.
- Test users are `feadm*@example.com`, created at the start and deleted at the end, even when a check fails.
- Browser tests use `playwright-core` (a server dev dependency) driving Chrome against `next dev -p 3055` with `NEXT_PUBLIC_API_URL=http://localhost:5055/api/v1`. The first page compile on the WD drive takes minutes, so they use long timeouts.

| Suite | Checks | Covers |
|---|---|---|
| `admin-e2e.ts` | 132 | admin area |
| `reports-appeals-e2e.ts` | 86 | reports and appeals |
| `site-settings-e2e.ts` | 55 | maintenance, registrations, banner |
| `issues-e2e.ts` | 61 | issue reports and attachments |
| `theme-topweek-e2e.ts` | 33 | saved theme, Top of the week |
| `email-e2e.ts` | 81 | everything email, including unread chat messages in the activity digest |
| `chat-e2e.ts` | 246 | chat over REST and the WebSocket, friends, files, cleanup, unread counts, mentions, mute, owner tools, the DM list |
| `calls-e2e.ts` | 38 | WebRTC voice/video call signaling, ICE servers, busy/offline/missed/declined/completed call messages |
| `learn-e2e.ts` | 78 | Learn's library: shelves, private file uploads, pages and search, notes, editable copies, share links, limits, cleanup |
| `learn-ai-e2e.ts` | 96 | Learn's AI tutor with the test AI: own keys (checked, encrypted, never sent back), default AI and models, each chat's model, chats, what the AI reads, streaming, failures explained, stopping, no limits |
| `learn-classes-e2e.ts` | 108 | Learn's classes (phase 3): class CRUD, private class chat sync, instant & approval-gated join links, in-app invites & bell notices, class shelf uploads/notes/search, copy from personal library with ref-counted file trash, private BYOK AI chats on class docs, access revocation on leave/remove/delete |
| `learn-homework-e2e.ts` | 65 | Learn's homework (phase 4): drafts & TipTap instructions, publish & API/DB immutability trigger, all 4 question kinds (single/multi MCQ, short, long, file with per-question `maxFiles` 1..5 toggle/cap), multi-file & code uploads with `attachment`+`nosniff`, per-file delete + Cloudinary trash trigger, server timer & auto-submit, late window & hard cutoff, private `graded` -> explicit `release` (default `canAppeal=false`), 6/4-tab workspace, multi-round appeals (`appeal-decision` approve/reject/re-appeal/close + single, per-homework & class-wide bulk `appeal-access` toggles), bell notices, cascade cleanup |
| `learn-ai-grading-e2e.ts` | 60 | Learn's AI grading & question extraction (phase 5): BYOK & strict Marking Scheme guard (`422 NO_MARKING_SCHEME`), private teacher marking scheme files, MCQ `gradingCriteria` stripping, draft-only `extract-questions` (single/multi MCQ, short, long, file `maxFiles`, HTML `instructions`, `timeLimitMinutes`, scanned PDF `422 UNREADABLE_FILE`, empty `422 NO_QUESTIONS_FOUND`, published `409`), AI Suggest Answer Sheet (Gemini + Claude, draft & published), multi-file & mixed image+code AI draft grading (MCQ lock, `maxFiles` cap, unreadable PDF -> `needsReview`), 2-decimal (`numeric(7,2)`) question points, partial-credit AI & manual grading (`0.75 + 0.88 = 1.63`, `0.5 + 3.25 = 3.75`), 3-decimal `400` guards, batch `grade-all` & `approve-all` (private `graded`, skipping `needsReview`) + `release-all`, `showModelAnswersAfterGrading` toggle, manual-only appeals, cleanup |
| `learn-audio-e2e.ts` | 26 | Learn's audio (phase 6): audio settings defaults & BYOK Gemini guards (including Claude-only users), saving TTS/STT models & voices, fallback to browser on key removal, POST /learn/audio/tts (WAV output & error handling), POST /learn/audio/stt (WAV/WebM magic bytes, language hint, non-audio rejection), document page text lookup access control |
| `learn-phase7-e2e.ts` | 27 | Learn's extras (phase 7): shelf woodTone/decoration, document coverStyle/coverColor/sequential shelfOrder, atomic slot swaps & cross-shelf moves (personal & class, owner-only guards), shared shelf decoration fields, Whole-App AI `<app_context>` injection & strict privacy isolation (drafts, removed posts/updates, pending/held opportunities, other users' private shelves/classes/docs never leak) |
| `learn-openai-sync-e2e.ts` | 23 | OpenAI BYOK & live model sync: saving/verifying/refreshing keys, filtered `chat`/`tts`/`stt` model buckets, OpenAI chat streaming, homework AI suggest & grading, OpenAI TTS/STT + browser fallback on key delete, Claude consecutive-turn sanitization, searchable `ModelPicker` & key masking UI |
| `notifications-e2e.ts` | 49 | the bell: grouping, live events, taking back, comments / replies / mentions, reading, paging, preferences, moderation notices, 90-day cleanup |
| `browser-e2e.ts` | 28 | browser: home, theme, settings, pages |
| `browser-email-e2e.ts` | 15 | browser: unsubscribe page, update email panel |
| `browser-chat-e2e.ts` | 19 | browser: two people chatting live, refresh and direct links, files, kick |
| `browser-chat-unread-e2e.ts` | 22 | browser: unread badges, the new-messages line, Chats list, mute, audio player, edit and delete a room |
| `browser-chat-moderation-e2e.ts` | 22 | browser: room moderation panel, sanctions, activity log, message reports |
| `browser-chat-voice-e2e.ts` | 23 | browser: recording, uploading, and playing voice messages |
| `browser-calls-e2e.ts` | 35 | browser: voice & video calls, incoming overlay, mute/camera, call cards |
| `browser-forms-e2e.ts` | 21 | browser: post, guide, journey, and opportunity forms |
| `browser-notifications-e2e.ts` | 17 | browser: the live bell count, the grouped list, reading, removing, Settings switches |
| `browser-learn-e2e.ts` | 41 | browser: Learn's library: login gate, shelves, adding files, the PDF reader, search to the page, notes, editable copy, a shared shelf opened by another member, phone layout |
| `browser-learn-ai-e2e.ts` | 62 | browser: no key prompt, Learn settings (masked keys + Show/Hide toggle, default AI and searchable `ModelPicker`, Refresh models, removing a key), the AI tutor beside a PDF, a chat's model picker, streamed answers, selection, page picture, stopping, chats, documents it reads, Ask AI page, phone sheet |
| `browser-learn-classes-e2e.ts` | 54 | browser: Learn's classes: creating a class, uploads, adding from personal library, search, read-only participant reader + AI tutor, private class chat (Class back link, Joined rooms badge, hidden from All rooms), instant & approval-gated join links, in-app invite accept, leave, remove member, ban/unban, 90-day history, notification settings, phone layout, delete class |
| `browser-learn-homework-e2e.ts` | 75 | browser: Learn's homework: 6-tab teacher & 4-tab student workspaces, TipTap instructions, Markdown/LaTeX/code questions & Preview, live Total pts badge, Allow multiple files toggle (default OFF=1 -> ON=2 -> 3), top & bottom countdown/Submit bar + inline Unanswered questions list, multi-file upload & per-file delete, private Graded -> Graded-tab Release (`Allow appeal` & `Allow appeals` default unchecked), bulk `Allow all appeals` / `Close all appeals` bar on Released tab with zero-reload `LEARN_SYNC` to students, multi-round Appeals (Approve -> Ungraded -> Re-release -> Reject & Close), 390px phone layout |
| `browser-learn-ai-grading-e2e.ts` | 39 | browser: Learn's AI grading & draft import: two-tab Draft Builder (`Build manually` / `Import from file (AI)`) with Settings always visible and `Instructions` + `Time limit` auto-fill, strict Marking Scheme gate (zero Class Shelf picker), marking scheme upload, AI draft rubric + overwrite confirmation, batch AI grade all, Carol manual review with 3-decimal validation & 2-decimal save (`11.75/14`) & marking scheme bar, Move AI drafts to Graded -> Graded-tab Release all, student revealed model answer with zero private leaks, 390px phone layout, zero console/page errors |
| `browser-learn-audio-e2e.ts` | 20 | browser: Learn's audio: Learn settings Audio card (Browser Free default -> Gemini AI unlock & persistence), Voice note upload -> Gemini STT -> Save as note, Document Reader Listen bar (Gemini playable WAV + Browser Free toggle), AI tutor mic & answer Listen button, Note editor Dictate button, phone layout |
| `browser-learn-phase7-e2e.ts` | 25 | browser: Learn's extras: decorated wooden shelf creation (mahogany + spider), Grid/Bookshelf toggle, book cover customization (Ornate Gilded + Forest Green), slot reorder & real HTML5 drag-and-drop (intra-shelf & cross-shelf), decorated shared shelf, class shelf decoration & book cover, Whole-App AI starter prompts & toggle persistence, phone layout |
| `learn-ai-live.ts` | — | live, by hand: checks your own Gemini / Claude keys (`LEARN_LIVE_TEST_*_KEY` in `.env`) and asks one question |
| `learn-ai-models-check.ts` | — | by hand: compares Learn's model lists with what Google and Anthropic offer |
| `mailpit-check.ts` | 7 | live, by hand: real emails into Mailpit (development server) |
| `resend-live.ts` | — | live, by hand: ⚠ sends real emails through Resend (to its test inbox) |

Every suite passed in its latest run. Before reporting, every change also passes `tsc` (server and client), `eslint`, and a reread for the backend rules. **When you add a feature, add or extend a suite here.**

---

## 11. Running it locally

```bash
# 1. Email inbox for development (all app email lands here)
mailpit                       # open http://localhost:8025

# 2. API (needs local Postgres farmer_db + local Redis running)
cd server
pnpm db:migrate               # apply new database changes
pnpm dev                      # NODE_ENV=development; stops at boot if Mailpit isn't running

# 3. Web
cd client && pnpm dev
```

Other scripts:
- `pnpm db:status` and `pnpm db:rollback`;
- `pnpm db:reset` (wipes the local database and Redis);
- `pnpm seed:fake` / `pnpm seed:fake:remove` (fake data for trying things out);
- `pnpm typecheck`.

---

## 12. What waits for a domain and money

All the code is ready. These steps are settings only:
1. Buy a domain (ideally serving the web app at `https://yourdomain.com` and the API at `https://api.yourdomain.com` so `__Host-` / `__Secure-` cookies remain same-site with `COOKIE_SAME_SITE=Lax`) and **verify it in Resend** (SPF/DKIM records, plus DMARC).
2. On the deployed server (Render):
   - `NODE_ENV=production`, `RESEND_API_KEY` (send-only is fine), and `EMAIL_FROM=Far Farm Land <hello@yourdomain.com>`;
   - a **new** `EMAIL_UNSUBSCRIBE_SECRET`;
   - `RESEND_WEBHOOK_SECRET`;
   - `https://` values for `API_PUBLIC_URL`, `CLIENT_URL` and `ALLOWED_ORIGINS`;
   - `TRUST_PROXY_HOPS=1`;
   - the Upstash variables, including `UPSTASH_REDIS_URL` (the `rediss://` address: chat's publish/subscribe needs a real connection, not the REST API). Host the API in the same region as Upstash (eu-central-1);
   - production OAuth & GitHub credentials (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_TOKEN`) and Cloudinary credentials — all strictly required in `NODE_ENV=production`.
3. On the deployed client (Vercel):
   - `NEXT_PUBLIC_SITE_URL=https://yourdomain.com`, `NEXT_PUBLIC_API_URL=https://api.yourdomain.com/api/v1`, `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`, and `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.
   - Replace/compress `client/src/app/opengraph-image.png` (and final logo/favicon assets) under ~300 KB at 1200×630 for crisp social link previews.
4. Add a Resend webhook pointing to `https://<api>/api/v1/email/webhooks/resend`, for the "email bounced" and "email complained" events.
5. Check Resend's plan limits; the free plan is small.
6. In Cloudflare Dashboard:
   - Create a **Cloudflare TURN key** (Realtime > TURN Server) and set `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` (required in production).
   - Create a **Cloudflare Turnstile widget** for your domain and set `TURNSTILE_SECRET_KEY` (server; required in production, dummy test keys refused at boot) and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (client).
   - Optionally proxy your domain through Cloudflare WAF / Bot Fight Mode for edge DDoS and scraper protection.
7. **Learn's AI keys:** members bring their own (Learn settings), so the server only needs `LEARN_AI_KEY_SECRET` (32 random bytes, base64) to encrypt them; changing it makes saved keys unreadable and members add them again. To check the real AIs by hand, put your own keys in `LEARN_LIVE_TEST_GEMINI_KEY` / `LEARN_LIVE_TEST_CLAUDE_KEY` (the server never reads these) and run `tests/e2e/learn-ai-live.ts`.

The server checks all of this at boot and lists anything missing.

---

## 13. What's next

1. The domain & production deployment steps in §12.
2. Future optional features & enhancements tracked in `ADDITIONALS.md`.

---

## 14. Decisions and why

Every decision that shapes how the app works, and the reason behind it. Where the reason is simply the owner's choice, it says so. Don't undo one of these without asking.

### How the code is written

| Decision | Why |
|---|---|
| **No DRY for logic; verbose code** | The owner's chosen style. Each function reads on its own from top to bottom, with no jumping into helpers, and changing one place can't silently break another. |
| **A try/catch in the same function for every risky line** | A sweep once found awaits with no error handling in earlier admin code. An error caught far away loses its context (which user, which post), so each one is caught where it happens. |
| **Log the whole error with `inspect(err, { depth: null })`** | `err.message` alone loses the cause, the stack, and fields like the Postgres error code. You can only fix what you can see. |
| **Raw errors to logs, friendly sentences to people** | Raw errors confuse people and can reveal internals. Logs are for developers. |
| **Result unions from services** | The controller must handle every outcome explicitly; TypeScript complains when one is forgotten. That makes status codes and messages consistent. |
| **Raw SQL with `pg`** | Chosen at the start of the project. Queries stay visible and exact (locks, CTEs, `unnest` batch inserts), with no hidden work behind them. |
| **Constraints in the database (CHECK, FK)** | Code can have bugs; the database is the last guard, so bad data can't be stored even by a mistake. |
| **Existing features are a pattern, not a template** | The owner wants serious, standard solutions (multipart, a real sanitizer) chosen without asking. Questions are for product decisions only. |
| **Frontend follows its own existing style** | The backend rules are for server code. The client already had a consistent way (TanStack Query per feature, toasts), and mixing styles would make it harder to read. |

### Local versus production

| Decision | Why |
|---|---|
| **`NODE_ENV` is the only switch** | Separate flags (an earlier `REDIS_DRIVER`) could disagree with `NODE_ENV` and cause confusion. The owner: "if we are local, everything should be local." Even Cloudinary's root folder follows `NODE_ENV`: `production` → `far-farm-land`, `development` → `far-farm-land-dev`, `test` → `far-farm-land-test`. |
| **Local Redis in development, Upstash in production** | Upstash is in Frankfurt. From the laptop each call took about 340 ms, and stalls over the 3-second timeout caused random 503 errors. |
| **Host the production API in the same region as Upstash** | For the same reason: the distance to Redis is added to every request that uses a rate limit. |
| **Mailpit in development, not the console** | There's no local Resend, and console output isn't a real email. Mailpit is a real inbox: you see emails exactly as people will, and nothing reaches real people. Also, without a domain, Resend can only deliver to the owner's address. |
| **The development server stops if Mailpit isn't running** | Otherwise emails would be lost silently and you'd think they were sent. |
| **Tests use the console driver** | Automated runs use fake `@example.com` addresses and read codes from the output; they must not depend on another program. |
| **Production refuses to boot with missing or unsafe settings** | Finding out at boot is better than a half-broken site, for example an http link in emails or one rate limit shared by everyone behind the proxy. |
| **No "before deploying" steps in reports** | There's no production yet, so such steps read as invented. |

### Security and accounts

| Decision | Why |
|---|---|
| **No tracking/advertising cookies → no cookie consent banner** | Only 3 strictly necessary `httpOnly` auth/security cookies (`__Host-ffl_at`, `__Secure-ffl_rt`, `__Secure-ffl_oauth`) are set, plus privacy-friendly Cloudflare Turnstile on `/register` and `/forgot-password`. Disclosed transparently in `/privacy`. |
| **Cloudflare Turnstile on `/register` & `/forgot-password` only** | Stops distributed bot signups and reset-email flooding without adding friction to Google/GitHub OAuth (which already verifies accounts) or logged-in posting/chatting (which are protected by verified-email gates and per-account Redis rate limits). |
| **All external integration keys optional in dev, required in production** | `CLOUDINARY_*`, `TURN_*`, `TURNSTILE_SECRET_KEY` (blocking dummy keys), `GOOGLE_CLIENT_*`, `GITHUB_CLIENT_*`, `GITHUB_TOKEN`, `RESEND_*`, and `UPSTASH_*` stay optional locally so dev/tests boot cleanly, and fail fast at startup if omitted in `NODE_ENV=production`. |
| **Cookies named `__Host-` and `__Secure-`, httpOnly** | The browser itself refuses them without HTTPS, and page scripts can't read them (protection against XSS). The refresh cookie is sent only to `/auth`. |
| **Refresh tokens replaced on every use; reusing an old one cancels the session** | A stolen refresh token gets noticed: the real user and the thief can't both keep using it. The short grace period exists because two browser tabs can refresh at the same moment. |
| **Codes and reset tokens stored only as hashes** | A database leak doesn't reveal codes anyone can use. |
| **argon2 for passwords, plus a leaked-password check** | argon2 is the current standard. The leaked-password check stops passwords that are already public. |
| **If the leaked-password check is slow, the password is allowed** | An outside service being slow or down must not block sign-ups and password resets. |
| **Redis down → 503 (rate limits fail closed)** | Rate limits protect login and codes from guessing. Letting everything through while Redis is down would open exactly that hole. |
| **Requests without an Origin header are allowed** | Mail apps' one-click unsubscribe and the Resend webhook don't send one. Browsers always do, and those are what the check is for. |
| **Account deletion has a grace period** | People delete by mistake, or regret it; logging in during the grace period restores the account. |
| **Posts and comments survive account deletion, shown as "Deleted user"** | The owner wants to keep community content, such as guides others rely on. Personal data is still removed. This needs a matching clause in the Terms. |
| **Making someone a super admin is done only in the database** | It's rare and powerful, so it must never be one click away. It also guarantees at least one super admin always remains. |
| **The moderation log copies the moderator's name and role** | The history must stay readable even after a moderator's account is deleted. |

### Product

| Decision | Why |
|---|---|
| **Delete only the mocks that block the feature being connected** | The owner plans to build those features. Removing mock UI early lost work, and the owner corrected it. |
| **Top of the week: 7 days; like 1, save 2, comment 3; no filler** | The site is just starting. Showing old posts as "top of the week" would be dishonest. A comment takes the most effort, so it scores highest. Views have no date, so they can't be counted for a week. |
| **The version label never invents a version** | It must reflect the latest real update, or nothing at all. |
| **New accounts use dark mode; the theme is saved on the account** | Dark is the owner's choice. Saving it on the account makes it follow the person to every device. |
| **Maintenance keeps the site readable** | People can still read during maintenance; only changes are paused, and admins can still work. |

### Email

| Decision | Why |
|---|---|
| **News and offers separate from Platform updates** | Different kinds of content: some people want product news but no marketing. |
| **All user notification & email toggles on by default** | Owner's choice: every in-app notification toggle and every email topic (`news_and_offers`, `platform_updates`, `opportunity_digest`, and all `activity_*` topics) starts on (`true`) until the member turns it off in Settings or via an unsubscribe link. |
| **Turning a topic on needs a verified email** | Never send to an address nobody has proven they own; it hurts the sender's reputation and can mean emailing strangers. |
| **No approval step for campaigns** | The senders (content creators and admins) are the app's own staff. |
| **Each update can be emailed only once** | Protects subscribers from duplicates and accidental double clicks. |
| **"Send me a test email"** | Check how it looks in a real inbox before it reaches everyone. |
| **Opportunity alerts as one daily digest** | One email per opportunity would flood inboxes; one summary a day is useful and respectful. |
| **Activity as one daily digest** | A daily summary keeps email volume low while the in-app bell handles instant updates. (Optional per-event email frequency is tracked in `ADDITIONALS.md`.) |
| **The email queue (outbox) instead of sending inside the request** | Requests stay fast. A failed send is retried. A crash doesn't lose or duplicate emails. Large sends happen gradually. |
| **Each email is checked again just before sending** | Things change between queueing and sending: someone unsubscribes, gets banned or bounces. The last check respects that. |
| **Name and address filled in at send time** | They might have changed since the email was queued. |
| **The unsubscribe page asks before acting** | Mail security scanners open every link in an email. If opening the link unsubscribed people, scanners would unsubscribe them without their knowledge. |
| **One-click unsubscribe headers** | Gmail and Yahoo require them from bulk senders, and they show a visible "Unsubscribe" button, which reduces spam reports. |
| **Unsubscribe links never expire** | An unsubscribe link in an old email must still work; that's both a legal expectation and basic respect. |
| **Bounces and complaints block future email** | Mail providers punish senders who keep emailing dead addresses or people who complained. Ignoring them would push every email (including login codes) into spam. |
| **`marketing_opt_in` replaced by `email_subscriptions`** | One place for every topic, with a record of when and how each choice changed. That's proof of consent, and no two sources can disagree. |
| **A send-only Resend key** | If the server is ever compromised, the key can't read or manage past emails. |

### What's next

| Decision | Why |
|---|---|
| **All email first, then WebSockets, then notifications** | The owner's order. The email base (topics, preferences, outbox) is ready for notification emails to plug into. |
| **No polling stand-in for notifications** | The owner: "no hacks". Asking the server every few seconds wastes resources and would be thrown away later. |
| **Chat stays out of the bell** | Owner's choice: a bell entry for every message would be hectic. Chat uses unread numbers like phone apps; the bell is for what happens to your posts, comments and account. |
| **Bell entries are grouped while unread** | "Jonas and 4 others liked your post" instead of five rows. Once read, new activity starts fresh so nothing is silently merged into something already seen. |
| **Taking an action back removes it from the bell** | An unlike or unfollow shouldn't leave a notification about something that no longer exists (and stops like/unlike spam). |
| **Moderation notices can't be turned off; activity can** | Decisions about your own content are something you must know about; likes and follows are a matter of taste. |
| **Notifications kept 90 days** | Owner's choice: the bell is for recent things; old rows only fill the database. |
| **The bell rides the chat WebSocket** | One connection per tab already exists, with login checks and Redis publish/subscribe across server copies; a second channel would duplicate all of it. |
| **Unread chat messages join the daily activity email** | A missed direct message is what people most want to hear about, but one email a day at most, never for muted chats or messages already read. |
| **Plain `ws`, not Socket.IO** | Already installed, and the client's WebSocket hook already uses the browser's built-in WebSocket. One less layer. |
| **Redis publish/subscribe for chat** | With more than one server copy, a message sent on one must reach people connected to another. |
| **Friends for direct messages** | Only friends can message each other directly, and blocking works both ways. Keeps strangers out of inboxes; the follow system stays for posts. |
| **Anyone can create rooms; owners moderate them** | The owner's choice. Each room's moderators handle its reports, not the site admins. |
| **Messages are kept; deleting wipes the content** | No retention job on messages. Moderators' deletions keep the text in the activity log for 90 days so a decision can be reviewed; the log itself is trimmed (30 / 90 days) so the database doesn't fill with noise. |
| **Files up to 10 MB** | Cloudinary's free plan limit for one file. |
| **No read receipts, unread markers or edit history** | The owner: too much. An edited message just says "edited". |
| **Voice and video calls last** | WebRTC needs a relay (TURN) server to work on many networks. Text chat brings most of the value first. Built 2026-12-22 with Cloudflare TURN (1,000 GB a month free, then $0.05/GB), used only when a direct connection fails. |

### Learn and AI

| Decision | Why |
|---|---|
| **BYOK across Gemini, Claude, and OpenAI in isolated provider folders** | Members mix and match whichever providers they have keys for (reading, tutor, and homework AI grading support all three; TTS and STT support Browser Free, Gemini, and OpenAI because Claude has no developer TTS/STT API). Each provider lives in its own folder (`gemini/`, `claude/`, `openai/`) with no shared logic. |
| **Live per-key model syncing instead of hardcoded model lists** | Hardcoded model lists go stale as providers launch new model families and retire old ones. Saving or refreshing a key queries that provider's live Models API and caches only `chat`, `tts`, and `stt` models (filtering out embeddings, image/video/music, robotics, and realtime/live endpoints). Providers without a saved key return `models: []` / `model: null` and their model/voice pickers stay hidden in Settings. |
| **Inline provider/SDK errors instead of disappearing toasts** | Every AI generation surface (chat, TTS/STT, note dictation, homework AI suggest & grading, Settings key save/refresh) renders the exact provider HTTP status and error message inline so it never vanishes after 4 seconds. Failed chat turns persist `error_message` on `learn_ai_messages` while staying excluded from `history` sent on later turns. |
| **Let providers and their SDKs handle provider concerns** | No artificial message limits, no short total chat timeouts cutting off slow reasoning models, and no fighting official SDK transport behavior. |
| **Sanitize conversation turns inside each provider client** | Stopping or failing a reply can leave consecutive same-role turns in history; sanitizing them before calling the provider prevents Claude HTTP 400 errors and keeps every provider reliable. |
| **Strict page context picker (1 page default, explicit range up to 20)** | Silently injecting neighbor pages wastes BYOK tokens and confuses answers. Reading strictly the current page by default — with an explicit range picker up to 20 pages — keeps token cost predictable and page citations exact. |
| **Explicit `PageMarker` blocks for edited PDFs and multi-page voice notes** | Editable notes converted from PDFs (and long voice transcripts > 3,000 chars) keep `<div data-type="page-marker" data-page="N"></div>` dividers (preserving blank/image-only pages; OCR is tracked in `ADDITIONALS.md`) so visual scroll position and AI page numbers stay 1-to-1. |
| **Client-side LRU TTS cache and strict Voice Note engine isolation** | Caching generated TTS WAV blobs in memory (24-entry LRU) prevents burning paid/free-tier TTS quota on replays; hiding `Upload audio` in Browser mode prevents silently charging an AI key when the member explicitly chose `Browser (Free)`. |
| **Built-in app guide in `LEARN_AI_SYSTEM_PROMPT` instead of a `Whole-app` UI toggle** | Putting the short Far Farm Land feature & route map in the cached system prompt lets Ask AI always guide members with clickable links without extra DB token overhead or clashing with the shelf-grouped `0/5` document picker. |
| **Keep Homework AI prompts in lockstep with question types (`GRADE_SUBMISSION_SYSTEM_PROMPT`)** | Every homework question kind (`mcq`, `short`, `long`, `file`) has its own strict grading rules, deliverable checks (e.g. `<uploaded_files count="..." names="..." />` for multi-file uploads), off-topic penalties, and 2-decimal partial-credit guidance in `server/src/features/learn/learn.homework.ai.service.ts`. **Whenever a new homework question style or submission format is added in the future, `GRADE_SUBMISSION_SYSTEM_PROMPT` (alongside `EXTRACT_QUESTIONS_SYSTEM_PROMPT` and `SUGGEST_ANSWER_SHEET_SYSTEM_PROMPT`) must be updated at the same time** so AI grading stays accurate and strict. |

---

## 15. Potential future changes (what to check if something breaks)

External providers and browser APIs evolve independently of our code. AI providers move fastest (every few months), while the rest of the app depends on a smaller set of slower-moving services. If something stops working after a provider update, check here first.

### AI providers (highest churn)

| Area | Where in code | What could change | What to check / update |
|---|---|---|---|
| **Google Gemini API version (`v1beta`)** | `server/src/features/learn/gemini/gemini.client.ts` | Google uses `v1beta` for `*-latest` aliases, preview models, and TTS/STT, and eventually promotes or replaces API versions (`v1`, `v2`). Calling `v1` on a `v1beta`-only model returns `HTTP 404 NOT_FOUND`. | Keep `apiVersion` aligned across all 5 `new GoogleGenAI(...)` calls (`checkGeminiKey`, `streamGeminiAnswer`, `generateGeminiJson`, `synthesizeGeminiSpeech`, `transcribeGeminiAudio`). |
| **Gemini model filtering & defaults** | `server/src/features/learn/gemini/gemini.client.ts` (`checkGeminiKey`) | Google launches new non-chat families (image, video, music, embedding, robotics, live duplex) or renames TTS/STT/Flash-Lite patterns. | Update the exclusion regex and `tts` / `transcribe` / `flash-lite` matching rules in `checkGeminiKey`. Run `NODE_ENV=development node --env-file=.env tests/e2e/learn-ai-models-check.ts` to inspect live buckets. |
| **Gemini TTS voices & audio format** | `server/src/features/learn/gemini/gemini.models.ts`, `gemini.client.ts` (`synthesizeGeminiSpeech`) | Google has no voices-list API, so voices (`Kore`, `Puck`, …) are a fixed enum; preview vs GA TTS models can return raw L16 PCM vs WAV. Also pass only raw `input.text` (never wrapper instructions) so Gemini doesn't speak instructions aloud. | Update `GEMINI_TTS_VOICES` if Google adds/retires voice names, and check `audioMime` PCM-to-WAV wrapping if Google changes the default audio encoding. |
| **Anthropic Claude API (`beta.messages`)** | `server/src/features/learn/claude/claude.client.ts` | Anthropic may move prompt caching or streaming methods between `claude.beta.messages` and stable `claude.messages`, change `$0 credit` error wording, or add developer TTS/STT endpoints in the future. | Check `streamClaudeAnswer`, `generateClaudeJson`, and `explainClaudeError` (especially the `/credit balance/i` check). If Anthropic launches TTS/STT, add them inside `learn/claude/` and wire `learn.audio.service.ts`. |
| **OpenAI Responses API & model prefixes** | `server/src/features/learn/openai/openai.client.ts`, `openai.models.ts` | OpenAI could introduce a new chat model prefix beyond `gpt-`, `o1`/`o3`/`o4`, `chatgpt-`, add/retire TTS voices, or change `responses.create` / `audio.speech.create` / `audio.transcriptions.create` parameters. | Update the prefix/exclusion filter in `checkOpenAiKey` and `OPENAI_TTS_VOICES` in `openai.models.ts`. |

### Rest of the app (lower churn, still external dependencies)

| Area | Where in code | What could change | What to check / update |
|---|---|---|---|
| **Cloudflare TURN (voice/video calls)** | `server/src/features/chat/chat.calls.ts` | Cloudflare Realtime TURN API URL (`rtc.live.cloudflare.com/v1/turn/keys/.../credentials/generate-ice-servers`), token format, or response shape. | Check `GET /api/v1/chat/calls/ice-servers` logs and Cloudflare Realtime TURN docs if calls fail on strict NAT/mobile networks. |
| **Resend email & Svix webhook** | `server/src/features/email/` | Resend SDK changes, webhook event names (`email.bounced`, `email.complained`), or Svix signature headers. | Check `email.service.ts` and `/api/v1/email/webhooks/resend` if deliveries fail or bounces stop suppressing addresses. |
| **Cloudinary (images, private raw files, voice MP3s)** | `server/src/db/cloudinary.ts`, `learn/`, `chat/`, `posts/`, `profile/` | Free-plan size/bandwidth caps (10 MB chat upload cap), signed private URL rules (`type: "private"`, `resource_type: "raw"`), or audio MP3 transcoding presets. | Check `cloudinary.ts`, `learn.cleanup.ts`, and `chat.cleanup.ts` logs if uploads, private Learn downloads, or voice-message playback fail. |
| **Google & GitHub OAuth + GitHub cards** | `server/src/features/auth/`, `server/src/features/github/` | OAuth endpoint/scope changes; GitHub's unauthenticated API rate limit (60 requests/hr per IP) can throttle project GitHub cards under real traffic. | Check OAuth callback URLs/scopes in Google Cloud / GitHub settings (optional server GitHub token is tracked in `ADDITIONALS.md`). |
| **Have I Been Pwned password check** | `server/src/features/auth/` | `api.pwnedpasswords.com/range/...` downtime or format changes. | Designed to fail open on timeout so sign-ups never lock out, but check stderr logs if checks consistently time out. |
| **Upstash Redis (production)** | `server/src/db/redis.ts` | Production uses `UPSTASH_REDIS_URL` (`rediss://`) for both rate limiting and WebSocket pub/sub; rate limits fail closed with HTTP 503 if Redis is unreachable. | Keep the API hosted in the same region as Upstash and watch connection limits / TLS settings. |
| **Browser Web APIs (Audio & PDF)** | `client/src/lib/features/learn/learnAudioApi.ts`, `LearnAudioControls.tsx`, `PdfViewer.tsx` | Browser `SpeechRecognition` is Chrome/Edge-only (Safari/Firefox need Gemini or OpenAI STT); `MediaRecorder` MIME support differs by browser; upgrading `react-pdf` requires matching `pdfjs-dist` and its worker path (`pdf.worker.min.mjs`). | Keep `react-pdf` and `pdfjs-dist` versions in sync whenever upgrading client packages. |
| **Runtime & framework major upgrades** | `server/package.json`, `client/package.json` | Node 26 native TypeScript execution, Express 5, Next.js 16 + React 19 + Tailwind CSS 4. | Always run `pnpm typecheck` (server), `pnpm lint` + `pnpm build` (client), and the E2E suites in `server/tests/e2e/` after major package upgrades. |
