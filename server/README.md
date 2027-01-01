# Far Farm Land (Server)

Backend API and WebSocket server for Far Farm Land. Runs directly on Node 26 with TypeScript, Express 5, PostgreSQL (`farmer_db` with raw SQL via `pg`), Redis, Cloudinary, `ws`, and Zod 4.

More details on endpoints, database tables, and project decisions are in [`../PROJECT_SUMMARY.md`](../PROJECT_SUMMARY.md).

## Requirements

- Node.js 26+ and `pnpm`
- Local PostgreSQL with the `farmer_db` database
- Local Redis (production uses Upstash)
- Mailpit running locally for dev emails (`http://localhost:8025`)

## Running locally

```bash
cp .env.example .env
pnpm install
pnpm db:migrate
pnpm dev
```

Fill in `.env` before starting (`src/config/env.ts` checks every variable at boot and prints anything missing or invalid). `NODE_ENV` (`development`, `test`, `production`) controls local vs production behavior.

## Scripts

- `pnpm dev`: run API with watch mode (`http://localhost:5000`)
- `pnpm typecheck`: typecheck `src/` and `scripts/`
- `pnpm build` / `pnpm start`: compile to `dist/` and run compiled JS
- `pnpm db:migrate`: apply pending SQL migrations
- `pnpm db:status` / `pnpm db:rollback`: check migration state or roll back the last one
- `pnpm db:new <name>`: create a new migration file in `migrations/`
- `pnpm db:reset`: reset local DB, re-run migrations, and clear local Redis keys
- `pnpm seed:fake` / `pnpm seed:fake:remove`: add or remove sample local data

## Folder layout

```text
server/
  migrations/               SQL migrations (-- migrate:up / -- migrate:down)
  scripts/                  migrate.ts, reset-db.ts, reset-redis.ts, seed-fake-data.ts
  tests/e2e/                E2E scripts (see tests/e2e/README.md)
  src/
    server.ts               startup checks, HTTP/WS server, background jobs, graceful shutdown
    app.ts                  Express middleware (request id, helmet, cors, rate limit, /api/v1, error handler)
    config/env.ts           reads and validates process.env
    db/                     psql.ts (pg pool), redis.ts (ioredis / Upstash), cloudinary.ts
    types/                  Express Request type extensions
    features/
      api.routes.ts         mounts every feature router under /api/v1
      <feature>/            *.routes.ts, *.controller.ts, *.service.ts, *.schema.ts, *.types.ts
```

Features live in `src/features/`: `auth`, `profile`, `follows`, `posts`, `comments`, `opportunities`, `updates`, `chat`, `friends`, `notifications`, `email`, `reports`, `appeals`, `issues`, `site`, `admin`, `github`, `health`, and `learn` (with separate `gemini/`, `claude/`, and `openai/` folders for BYOK AI).

## How it is structured

- Auth uses `httpOnly` cookies (`__Host-ffl_at` access JWT and `__Secure-ffl_rt` rotating refresh token with reuse detection), plus Cloudflare Turnstile verification (`auth.turnstile.service.ts`) on `/auth/register` and `/auth/password/forgot` (optional in dev, required in production).
- Rate limits use Redis fixed windows, and Redis pub/sub fans out live chat and notification events across server instances.
- Background jobs in `src/server.ts` run with overlap guards: hourly cleanup (expired auth rows, finished account deletions, moderation cleanup, old email queue rows, deleted Cloudinary files, 90-day notifications), email outbox and daily digests, and a 60-second sweep that auto-submits expired Learn homework timers.
- Backend style: no shared logic helpers (verbose step-by-step functions instead; shared types and constants are fine), explicit `try/catch` in the same function logging the full error with `inspect(err, { depth: null })`, services return `{ outcome }` unions, and errors use `{ error: { code, message, fields? } }`.

## Tests

E2E scripts are in [`tests/e2e/`](./tests/e2e/) and run directly against a test API on port `5055` (`NODE_ENV=test`). See [`tests/e2e/README.md`](./tests/e2e/README.md) for how to run each suite.
