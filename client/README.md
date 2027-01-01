# Far Farm Land (Client)

Frontend for Far Farm Land, built with Next.js 16 (App Router), React 19, TanStack Query 5, Tailwind CSS 4, shadcn/ui, Tiptap 3, react-pdf, and Zustand.

More details on the full project are in [`../PROJECT_SUMMARY.md`](../PROJECT_SUMMARY.md).

## Running locally

```bash
cp .env.example .env.local
pnpm install
pnpm dev
```

The app runs on `http://localhost:3000`. Set `NEXT_PUBLIC_API_URL` (`http://localhost:5000/api/v1` by default), `NEXT_PUBLIC_SITE_URL`, and optional `NEXT_PUBLIC_TURNSTILE_SITE_KEY` in `.env.local` (see `.env.example`).

If Turbopack times out on PostCSS on an external drive, start it with webpack instead:

```bash
pnpm exec next dev --webpack
```

## Scripts

- `pnpm dev`: start dev server
- `pnpm build`: build for production
- `pnpm start`: run the production build
- `pnpm lint`: run ESLint
- `pnpm exec tsc --noEmit`: run TypeScript check

## Routes

- `app/(auth)/`: login, register, verify email, forgot/reset password, restore account
- `app/(main)/`: home, posts, opportunities, updates, profile, settings, liked, saved, notifications, appeals, issue reports, unsubscribe, admin panel, legal pages
- `app/(chat)/`: full-screen chat rooms (`/chat/pub/[roomId]`), direct messages (`/chat/dm/[roomId]`), and 1-to-1 calls
- `app/(learn)/`: full-screen Learn area (`/learn`, document reader, Ask AI, classes, homework, Learn settings, shared links)

## Folder layout

```text
client/src/
  app/                        Next.js App Router pages, layouts, globals.css
  styles/bookshelf.css        CSS variables and textures for Learn wooden shelves and book covers
  components/
    layouts/                  header, sidebar, footer, chat, learn, providers, pages/<feature>/
    shared/                   reusable pieces (Page, PageHeader, MaintenanceGuard, TurnstileWidget, flourishes)
    ui/                       shadcn/ui primitives
  hooks/                      shared hooks (useChatWebSocket, useDebounce, etc.)
  lib/
    api/client.ts             apiRequest, apiUpload, ApiError, getErrorMessage
    features/<feature>/       TanStack Query hooks (*Queries.ts), types, Zod schemas
    stores/                   Zustand stores for small client-only UI state (uiStore, chatStore)
    utils/                    formatting, URL helpers, permissions, cn() in lib/utils.ts
  types/                      shared types
```

## Notes

- Server data is managed with TanStack Query (`lib/features/<feature>/*Queries.ts`). Requests go through `apiRequest` or `apiUpload` with `credentials: "include"`, and expired access cookies refresh once automatically on a `401`.
- Chat, calls, and the notification bell share one WebSocket connection per tab (`chatSocket.ts` and `useChatWebSocket`), which updates the TanStack Query caches directly.
- Zustand is only used for client-only UI state (auth popup, open chat room presence/reply state).
- Global light and dark themes live in `src/app/globals.css`. Custom shelf wood tones and book covers live separately in `src/styles/bookshelf.css`.
