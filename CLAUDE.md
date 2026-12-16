# CLAUDE.md

This file guides Claude Code when working in this repository.

## Working rules

1. **Plan first.** Before any change, lay out the plan and its steps, and get agreement before acting.
2. **Premium quality.** Everything shipped should look and feel finished: polished UI, clear copy, no placeholders or rough edges.
3. **Bright colours that match the frontend.** Use Hafletna's Electric Blue identity in any new UI, report or tool:

   | Token | Hex | Use |
   |---|---|---|
   | Electric Blue | `#4c7dff` | primary accent, buttons, highlights |
   | Deep Blue | `#2f5bd8` | accent text, hover states |
   | Sky | `#8fb0ff` / `#6b94ff` | secondary series, gradients |
   | Midnight | `#17123a` | headings, dark surfaces |
   | Mist | `#eef3ff` / `#e1e9fd` | page and card backgrounds |

   Fonts: `Hafletna Condensed`, `Hafletna Editorial` and `Hafletna Arabic` from `Frontend/public/fonts/homepage-fonts.css`.
4. **Good structure.** Follow the existing folder and module patterns below. Keep files focused and named by feature.

## Project

**Hafletna** is an event ticketing and operations platform for Egyptian venues. It has three apps in one repo, each with its own `package.json` and `node_modules` (no workspace tooling):

| Folder | What it is | Stack |
|---|---|---|
| `Backend/` | REST API, workers, AI assistant | Node 24, Express 5, TypeScript, Prisma 5 + PostgreSQL (pgvector), Redis + BullMQ, Zod |
| `Frontend/` | Customer site and admin console | React 19, Vite, React Router 7, TypeScript, plain CSS |
| `Scanner/` | Gate-staff ticket scanner app | Expo / React Native, Expo Router (see `Scanner/AGENTS.md`) |
| `Performance/` | Load and latency testing lab | Node runner + React/Vite dashboard (see below) |

Setup, environment variables, database options (local vs. Supabase pooler), Stripe, email, Google OAuth and Gemini are documented in [LOCAL-DEVELOPMENT.md](LOCAL-DEVELOPMENT.md). Read it before changing config or infra.

## Commands

Run the whole stack from the repo root (Windows):

```powershell
./Start-Hafletna.ps1     # or: node scripts/start-hafletna.mjs
./Stop-Hafletna.ps1      # orderly shutdown; -WhatIf to preview
```

Backend (`cd Backend`):

```powershell
npm run dev                  # nodemon + ts-node on src/server.ts (port 3000)
npm run build                # tsc compile + copy venue layouts into dist (npm start runs dist)
npx prisma generate
npx prisma migrate deploy    # run after every pull
npx prisma migrate dev --name <change>   # create a new migration
npm run layouts:check        # validate venue layout JSON
npm run seed:venues; npm run seed:events; npm run seed:demo   # dev data only, never production
npm run ai:check             # verify Gemini + pgvector setup
node -r ts-node/register --test tests/email-redis.test.cjs tests/public-cache.test.cjs
node tests/integration-smoke.cjs   # full isolated integration suite (see Backend/tests/README.md)
```

Frontend (`cd Frontend`):

```powershell
npm run dev       # Vite on http://localhost:5173
npm test          # node --test over the explicit list in package.json
npm run build     # tsc -b && vite build
npm run lint
```

A new frontend test file must be added to the `test` script list in `Frontend/package.json`; it is not discovered automatically.

Scanner (`cd Scanner`): `npx expo start`, `npx expo lint`, `npx tsc --noEmit`. Install packages with `npx expo install`, not `npm install`.

Root: `node --test scripts/prisma-client.test.mjs` checks the launcher's Prisma regeneration rules.

**Before calling work done:** Backend `npm run build`; Frontend `npm test`, `npm run build`, `npm run lint`.

## Backend architecture

- Entry: `src/server.ts` → `src/app.ts`, which mounts every router under `/api/*` (auth, events, ticket-categories, venues, inventory, orders, payments, tickets, refunds, gate, admin, assistant, uploads).
- Each feature lives in `src/modules/<feature>/` as `*.routes.ts` → `*.controller.ts` → `*.service.ts`. Keep HTTP concerns in controllers and business/DB logic in services.
- Auth: `middleware/auth.middleware.ts` provides `protect` and `restrictTo('ADMIN')`. JWT in cookies, Google OAuth via Passport (`config/google.ts`). Gate staff use separate auth in `modules/gate/gate.middleware.ts`.
- Validation: Zod schemas with `middleware/validate.middleware.ts`.
- Public reads (`GET /api/events`, `/api/events/:id`, `/api/venues`) are served through `utils/publicCache.ts` (memory cache, single flight, stale-while-revalidate, gzip, ETag, CDN headers). A middleware in `app.ts` clears it after any successful write under `/api/admin`, `/api/events`, `/api/venues`, `/api/ticket-categories`. Never cache per-user data there, and never use it for holds or checkout.
- Prisma `relationJoins` is on: load related rows with `include`/`select` (one JOIN) instead of separate queries. Every query is a ~75 ms round trip to Supabase, so count round trips when adding reads.
- Config: all env access goes through `src/config/env.ts`.
- Ports and adapters: payments use `payment.port.ts` with `simulator.provider.ts` (default) and `stripe.provider.ts`, selected by `PAYMENT_PROVIDER`. The LLM uses `intelligence/llm/llm.port.ts` with a Gemini adapter. Add providers as new adapters; don't leak provider names into callers.
- Background jobs: email via BullMQ (`modules/platform/email.*`), account deletion worker in `modules/auth/`.
- AI assistant: `modules/intelligence/` covers chat (customer + read-only admin tools, mood tagging, Gemini Live voice over `ws`) and knowledge (pgvector RAG over `KnowledgeChunk`).
- Venue seat maps are JSON in `modules/venues/layouts/`. Re-run `seed:venues` after changing them.

### Concurrency and transactions (important)

- Ticket holds and order holds are implemented as **PostgreSQL functions** (see migrations `*_hold_functions`) using `pg_advisory_xact_lock`.
- Every interactive Prisma transaction must call `guardTx(tx)` (`src/utils/guardTx.ts`) as its first statement.
- The app runs on Supabase's **session pooler** for speed, but must stay able to run behind the **transaction pooler** (pgbouncer) for multi-instance deployments. Do not introduce session-level `SET`, `LISTEN/NOTIFY`, session advisory locks, prepared-statement reliance or temporary tables.
- Stripe webhooks need the raw body. `app.ts` registers `express.raw` for that route before `express.json`; keep that order.

### Database

- Schema: `Backend/prisma/schema.prisma`. Never edit an applied migration; add a new one.
- Core models: User, Venue/Seat/VenueZone, Event, TicketCategory, Order/OrderItem/Payment, Ticket, Hold, Transfer, Refund, StaffAccount/StaffEventAssignment/Device/ScanRecord, Notification, AuditLog, KnowledgeChunk, ChatMood.

## Frontend architecture

- Routes are defined in `src/App.tsx`. Customer pages sit under a discovery layout. `/admin` is the live admin console (`Components/Console/`, lazy-loaded). `/admin-preview` is the older sample-data admin design (`Components/Admin/`).
- Feature folders live in `src/Components/<Feature>/`, typically with a `*Provider.tsx` + `*Context.ts`, `strings.ts` for user-facing copy, and `live*.ts` modules that call the backend. Several folders have their own `README.md`; read it before changing that feature.
- API clients live in `src/lib/*Api.ts` on top of `src/lib/api.ts`. The base URL comes from `VITE_API_URL` (default `http://localhost:3000`).
- User-facing text belongs in the feature's `strings.ts`, not inline in components.
- Tests are `node:test` `.mjs` files in `Frontend/tests/` with fixtures and fake servers in `tests/fixtures/`.

## Scanner

- Follow `Scanner/AGENTS.md`. Expo APIs change between SDKs, so check the versioned docs rather than relying on memory.
- `src/api/index.ts` uses the real backend for login, events and scanning; guest list and manual admission still use `mock.ts`.

## Performance testing (`Performance/`)

A separate app that measures how long reads take under different traffic levels. It has a Node runner (`runner/`, 127.0.0.1:4100) and a React dashboard (`src/`, Vite on http://localhost:5190). See `Performance/README.md`.

```powershell
cd Performance; npm install; npm run dev     # runner + dashboard together
npm test                                     # engine maths (percentiles, timeline)
```

- **DB suite** loads the real Backend services (`listEvents`, `getEventById`, `getAllVenues`) through Backend's `ts-node` and Prisma client, using `Backend/.env`. It measures pure database time.
- **API suite** calls the running backend on localhost. For it, start the backend with `PERF_TEST=true` in `Backend/.env`, which skips the general rate limiter outside production.
- Levels: Normal (1 user, 50 requests), Low (5 users), Heavy (500), Spike (1,000), each 30 s after a 5 s warm-up.
- Grades (`src/format.ts`): Excellent = p95 < 300 ms, p99 < 1 s, no errors; Good = p95 < 1 s, errors < 0.1%. Targets: Normal/Low/Heavy Excellent, Spike at least Good. Run the API suite after any change to public reads and keep these passing.
- Every run is saved to `Performance/results/*.json`. Compare a baseline run with an after-change run to prove an optimisation.
- **Pool size sweep** runs the DB suite across pooler × `connection_limit` settings and recommends one. The measured choice is the **Supabase session pooler (5432) with `connection_limit` = Supabase pool size (15)**. The transaction pooler (6543, `pgbouncer=true`) costs about 5 round trips per query. Rerun the sweep if the Supabase plan or pool size changes.
- The pool of 15 is shared by every process (backend, migrations, seeds, the lab's DB suite). Stop the backend before migrating, or use a smaller limit.
- `Performance/HOW-IT-WORKS.md` explains the engine, both data paths, the metrics and the pool findings.
- Suites are read-only. The runner refuses `NODE_ENV=production`. Never point it at a production database.

## Conventions and safety

- Never commit `.env` files, secrets, API keys or database files. Only `.env.example` files with placeholders are tracked.
- Use Stripe test keys only. Gemini free tier may be used to train Google models, so send it test data only.
- Comments in this codebase explain *why* (often referencing BRD sections like `FR-LST-01`). Keep that style.
- Express route order matters: static paths such as `/admin` must be registered above `/:id`.
