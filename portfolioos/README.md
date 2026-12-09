# EveryPaisa

Multi-asset portfolio tracking and accounting for Indian investors, families, advisers and CAs: stocks, mutual funds,
F&O, PF/PPF, property, rentals, insurance, loans, vehicles, tax reports, Tally export, family sharing and an AI
assistant.

There are two docs to read:

- **This README** covers setting up, running, testing, deploying and releasing.
- **[`ARCHITECTURE.md`](ARCHITECTURE.md)** covers how the code is organised, how a request flows, the rules the
  code must never break, and the main subsystems. Read it before changing anything.

## Tech stack

- **Web** (`apps/web`): React 18, TypeScript, Vite, Tailwind and shadcn/ui, React Query, Zustand, React Router,
  React Hook Form with Zod, Recharts.
- **API** (`packages/api`): Node 20, TypeScript (ESM), Express, Prisma on PostgreSQL 15, Redis 7 with Bull queues,
  Zod, pino, decimal.js, Playwright for portal automation, Sentry.
- **Shared** (`packages/shared`): types, money helpers, tax maths and plan entitlements, used by both web and API.
- **Desktop** (`apps/desktop`): an Electron window onto the hosted web app.
- **Extension** (`extension/`, at the repo root): a browser extension that fetches PF/PPF passbooks.
- **Hosting**: Railway. pnpm workspaces monorepo.

## Local setup

You need Node 20+, pnpm 9+ and Docker. Run every command from `portfolioos/`.

```bash
cp .env.example .env              # then fill in what you need; placeholders only, never commit secrets
docker compose up -d              # Postgres + Redis
pnpm install
pnpm --filter @everypaisa/api prisma:generate
pnpm --filter @everypaisa/shared build      # shared/dist is gitignored; rebuild after editing packages/shared
pnpm db:migrate                   # apply migrations
pnpm db:seed                      # demo user
pnpm dev                          # API + web together
```

- Web: http://localhost:3030
- API: the web dev server and the web client expect the API on **port 3020**. Set `PORT=3020` in `.env`; the
  code's default and `.env.example` still say 3001.
- Demo login (local seed only): `demo@everypaisa.in` / `Demo@1234`

## Everyday commands

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm dev:api` / `pnpm dev:web` | Run both apps, or one of them |
| `pnpm -r run lint && pnpm -r run typecheck && pnpm -r run build` | The full pre-merge check |
| `pnpm -r run test` | All tests (the API part needs Postgres and Redis, see below) |
| `pnpm db:migrate` / `pnpm db:studio` | Create and apply a migration / browse the database |
| `node scripts/feature-index.mjs --write` | Regenerate the feature index in `ARCHITECTURE.md` |

## Running the API tests

The API tests only mean something against a setup that matches production in two ways.

**1. A database role that does not bypass row-level security.** The app connects as `portfolioos_app`
(`NOSUPERUSER NOBYPASSRLS`). Superusers bypass RLS, so tests run as `postgres` pass for the wrong reason.

```bash
docker run -d --name ep-test-db -e POSTGRES_PASSWORD=test -e POSTGRES_DB=eptest -p 55502:5432 postgres:15

# Migrations create the app role (with a local-only dev password) and the policies.
DATABASE_URL=postgresql://postgres:test@localhost:55502/eptest \
DIRECT_URL=postgresql://postgres:test@localhost:55502/eptest \
  npx prisma migrate deploy

# Run the suite as the app role; DIRECT_URL stays on the owner.
DATABASE_URL=postgresql://portfolioos_app:portfolioos_app_dev@localhost:55502/eptest \
DIRECT_URL=postgresql://postgres:test@localhost:55502/eptest \
  pnpm --filter @everypaisa/api test
```

Prisma migrations use `DIRECT_URL`. If you only override `DATABASE_URL`, migrations go to whatever `DIRECT_URL`
in `.env` points at.

**2. Redis.** Some tests go through the real queue and time out without it:
`docker run -d --name ep-test-redis -p 6379:6379 redis:7-alpine`.

What the layers cover: `test/invariants` checks the architecture rules (RLS isolation, idempotency, decimal
precision, capital-gains recompute); `test/services` and `test/ingestion` check behaviour; `test/smoke` drives
every report route in every format. The API suite runs one file at a time on purpose and takes about 25 minutes,
so run it in the background.

**GitHub does not run the full suite.** The root `.github/workflows` only run security checks, the AI tests and
desktop releases. Run the tests yourself before merging.

## Deploying

- **Merging to `main` deploys.** Railway builds `packages/api/Dockerfile` (`railway-api.toml`) and the web app
  (`railway-web.toml`).
- On every API boot `start.sh` runs `prisma migrate deploy`, then starts the server. **A merged migration is a
  production migration.**
- Railway's healthcheck is `/ready`.
- **Database role:** production must connect as `portfolioos_app` with its own password, never the owner role. An
  owner connection bypasses all row-level security. The API refuses to boot in production while a connection
  string still has the committed dev password.
- **Secrets** (`SECRETS_KEY`, `APP_ENCRYPTION_KEY`, API keys) live only in Railway variables. Every environment has
  its own values. A key that has ever been pasted into a chat, ticket or log must be rotated.

### Scaling for launch

- **Web and worker split.** `PROCESS_ROLE` splits web and background work (see `ARCHITECTURE.md`). Splitting adds a
  Railway service and costs money, so it's the owner's call.
  - Run **exactly one** worker; scheduled jobs aren't leader-elected.
  - Deploy the worker before switching the API to `PROCESS_ROLE=web`.
- **Database connections.** The pool is bounded by `DB_POOL_SIZE` (default 20 web, 10 worker); `DB_POOL_TIMEOUT_S`
  sets the pool timeout. Check that Postgres `max_connections` covers every process.
- **Queue concurrency.** `GMAIL_SCAN_CONCURRENCY` and `IMPORT_CONCURRENCY` (default 2) tune the queues without a
  code change.
- **Load testing.** `node scripts/loadtest.mjs` ramps from 25 to 1000 virtual users against a local or staging API.
  - Measured 2026-12-03: one web process tops out around 450 requests a second.
  - Adding API replicas is the lever if a launch-day burst feels slow.
- **Invite in waves.** Invite users 100–200 at a time. Gmail connect starts a whole-inbox scan; the queue runs two at
  a time, so a big wave just waits.

## Releasing the desktop app

Web and API changes reach desktop users automatically; the app loads the live site. Only changes in `apps/desktop`
(window, menus, updater, icon) need a desktop release:

1. Raise `"version"` in `apps/desktop/package.json` and merge to `main`. Versions must only ever go **up**.
2. GitHub → Actions → **desktop-release** → Run workflow on `main`. This uploads the installers to a **draft**
   release.
3. Download and try the installer from the draft. Then **Publish release**, as the latest release and **not** as a
   pre-release, which the updater ignores.
   - Windows apps update themselves.
   - macOS users get a download prompt.

To pull a bad release, delete it on GitHub, then release a higher version. **Never change** `appId`,
`extraMetadata.name` or `publish` in `apps/desktop/electron-builder.yml`; installed apps use them to find their
updates. Installers are unsigned for now: Windows shows a SmartScreen warning the first time, and on macOS the first
open needs right-click → Open.

Run the desktop app locally:

```bash
pnpm --filter @everypaisa/desktop start                                            # against the live site
EVERYPAISA_APP_URL=http://localhost:4173 pnpm --filter @everypaisa/desktop start   # against a local build
```

## Working conventions

- Branch off `origin/main` into a separate git worktree. Use Conventional Commits (`feat:`, `fix:`, `docs:` and so
  on), one logical change per commit.
- Before merging, run lint, typecheck, build and tests, chained with `&&`.
- Ask before destructive database operations, auth changes, or anything that touches production.
- AI coding agents also read the root `CLAUDE.md`.

## License

MIT
