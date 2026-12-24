# Far Farm Land — Server

Backend API and WebSocket server for Far Farm Land. Built with **Node 26** (running TypeScript directly), **Express 5**, **PostgreSQL** (`farmer_db`, raw SQL via `pg`), **Redis**, **Cloudinary**, **ws**, and **Zod 4**.

For full architecture notes, endpoints, tables, and product decisions, see [`../PROJECT_SUMMARY.md`](../PROJECT_SUMMARY.md).

## Prerequisites

- Node.js `>=26` and `pnpm`
- PostgreSQL running with the `farmer_db` database
- Local Redis running (development & tests; Upstash in production)
- [Mailpit](https://mailpit.axllent.org/) running locally for development email (`http://localhost:8025`)

## Quick Start

```bash
cp .env.example .env      # fill in database, Cloudinary, OAuth, and secret keys
pnpm install
pnpm db:migrate           # apply SQL migrations to farmer_db
pnpm dev                  # http://localhost:5000 (auto-restarts on file changes)
```

`src/config/env.ts` validates every setting on boot and lists anything missing or invalid before starting. `NODE_ENV` (`development` | `test` | `production`) controls local vs. production behavior.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Run API locally with watch mode (`NODE_ENV=development`) |
| `pnpm typecheck` | Typecheck `src/` and `scripts/` |
| `pnpm build` / `pnpm start` | Compile to `dist/` and run compiled JS |
| `pnpm db:migrate` | Apply pending migrations in `migrations/` |
| `pnpm db:status` / `pnpm db:rollback` | Check migration status or roll back the last migration |
| `pnpm db:new <name>` | Create a new timestamped SQL migration file |
| `pnpm db:reset` | Wipe local DB, re-migrate, and clear local Redis keys |
| `pnpm seed:fake` / `pnpm seed:fake:remove` | Seed or remove sample local data |

## Folder Layout

```text
server/
├─ migrations/              # Reversible SQL migrations (-- migrate:up / -- migrate:down)
├─ scripts/                 # migrate.ts, reset-db.ts, reset-redis.ts, seed-fake-data.ts
├─ tests/e2e/               # Real-API and Playwright E2E scripts (see tests/e2e/README.md)
└─ src/
   ├─ server.ts             # Entry point: boot checks, HTTP/WS server, background jobs, graceful shutdown
   ├─ app.ts                # Express app: request ID, security headers, CORS, rate limit, /api/v1, error handler
   ├─ config/env.ts         # Single place that reads and validates process.env
   ├─ db/                   # psql.ts (pg pool), redis.ts (ioredis / Upstash), cloudinary.ts
   ├─ types/                # Express Request augmentations & ambient declarations
   └─ features/
      ├─ api.routes.ts      # Mounts every feature router under /api/v1 (after maintenance gate)
      └─ <feature>/         # Self-contained vertical slice:
         ├─ *.routes.ts     # Declarative Express routes & middleware
         ├─ *.controller.ts # Zod validation, rate limits, outcome -> HTTP status mapping
         ├─ *.service.ts    # Raw SQL & transactions returning discriminated { outcome } unions
         ├─ *.schema.ts     # Zod input schemas
         └─ *.types.ts      # Response types, constants, and static SQL projections
```

Feature folders include `auth`, `profile`, `follows`, `posts`, `comments`, `opportunities`, `updates`, `chat`, `friends`, `notifications`, `email`, `reports`, `appeals`, `issues`, `site`, `admin`, `github`, `health`, and `learn` (with isolated `gemini/` and `claude/` folders for BYOK AI tutor, grading, and audio).

## How It Works

- **Auth:** `httpOnly` cookies (`__Host-ffl_at` access JWT + `__Secure-ffl_rt` rotating refresh token with reuse detection).
- **Rate limits & caching:** Redis fixed-window limits (`rl:<area>:...`), plus Redis pub/sub for live chat and notification events across instances.
- **Background jobs** (managed in `src/server.ts` with overlap guards):
  - Hourly cleanup (expired auth tokens, finished account deletions, moderation cleanup, old email outbox rows, trashed Cloudinary files, 90-day notifications)
  - Email outbox sender & daily digest checks
  - 60-second Learn homework timer auto-submit sweep
- **Coding conventions:**
  1. **No DRY for logic** — functions read step by step without shared logic wrappers (shared types/constants are fine).
  2. **Explicit `try/catch` in the same function** for every risky call, logging the full error via `inspect(err, { depth: null })` to `stderr` while returning friendly JSON `{ error: { code, message, fields? } }` responses.

## Testing

End-to-end tests live in [`tests/e2e/`](./tests/e2e/) and run directly against a test API on port `5055` (`NODE_ENV=test`). See [`tests/e2e/README.md`](./tests/e2e/README.md) for commands and suite coverage.
