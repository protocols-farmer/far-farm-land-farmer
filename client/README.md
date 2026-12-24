# Far Farm Land — Client

Web frontend for Far Farm Land. Built with **Next.js 16** (App Router), **React 19**, **TanStack Query 5**, **Tailwind CSS 4**, **shadcn/ui**, **Tiptap 3**, **react-pdf**, and **Zustand**.

For full architecture notes and backend details, see [`../PROJECT_SUMMARY.md`](../PROJECT_SUMMARY.md).

## Quick Start

```bash
cp .env.example .env.local   # set NEXT_PUBLIC_API_URL and NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME
pnpm install
pnpm dev                     # http://localhost:3000
```

> If Turbopack hits a slow PostCSS timeout on external drives, run `pnpm exec next dev --webpack`.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Start Next.js dev server (`http://localhost:3000`) |
| `pnpm build` | Build production bundle |
| `pnpm start` | Serve production build |
| `pnpm lint` | Run ESLint (including React Compiler checks) |
| `pnpm exec tsc --noEmit` | Run TypeScript typecheck |

## Route Groups

| Group | Routes | Purpose |
| --- | --- | --- |
| `app/(auth)/` | `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`, `/restore-account` | Authentication and account recovery |
| `app/(main)/` | `/`, `/posts`, `/opportunities`, `/updates`, `/profile`, `/settings`, `/liked`, `/saved`, `/notifications`, `/appeals`, `/report-issue`, `/unsubscribe`, `/admin/*`, legal pages | Main community platform & staff admin area |
| `app/(chat)/` | `/chat`, `/chat/pub/[roomId]`, `/chat/dm/[roomId]` | Full-screen Chat & 1-to-1 WebRTC calls |
| `app/(learn)/` | `/learn`, `/learn/doc/[documentId]`, `/learn/ai`, `/learn/classes/*`, `/learn/settings`, `/learn/shared/[token]` | Full-screen Learn mini-app (library, wooden bookshelf, BYOK AI tutor, classes, homework, AI grading, audio) |

## Folder Layout

```text
client/src/
├─ app/                        # Next.js App Router pages, layouts, globals.css, metadata routes
├─ styles/
│  └─ bookshelf.css            # Dedicated CSS variables & textures for Learn wooden shelves & book covers
├─ components/
│  ├─ layouts/
│  │  ├─ header/ sidebar/ footer/ chat/ learn/ providers/
│  │  └─ pages/<feature>/      # Feature screen components
│  ├─ shared/                  # Shared UI pieces (Page, PageHeader, MaintenanceGuard, flourishes…)
│  └─ ui/                      # shadcn/ui primitives (--radius: 0)
├─ hooks/                      # Shared React hooks (useChatWebSocket, useDebounce, etc.)
├─ lib/
│  ├─ api/client.ts            # apiRequest / apiUpload / ApiError / getErrorMessage (auto-refreshes cookies on 401)
│  ├─ features/<feature>/      # TanStack Query hooks (*Queries.ts), feature types, and Zod schemas
│  ├─ stores/                  # Small client-only Zustand stores (uiStore.ts, chatStore.ts)
│  └─ utils/                   # Formatting, URL builders, permissions, cn() in lib/utils.ts
└─ types/                      # Shared domain types
```

## How It Works

- **Server data:** All API data lives in **TanStack Query** (`lib/features/<feature>/*Queries.ts`) using `apiRequest` / `apiUpload` with `credentials: "include"`. Expired access tokens refresh automatically once on `401`. There is no Redux and no mock API server.
- **Realtime:** One WebSocket connection per browser tab (`chatSocket.ts` + `useChatWebSocket`) drives live chat messages, typing indicators, unread counts, WebRTC call signaling, and the notification bell by updating TanStack Query caches directly.
- **Client state:** Zustand holds only ephemeral UI state (open auth modal, active chat room presence/reply state).
- **UI & styling:** Global parchment/sepia light and dark themes live in `src/app/globals.css` (`--radius: 0` across UI chrome). Learn's decorative wooden shelves and 3 book cover styles are isolated in `src/styles/bookshelf.css` via CSS variables.
