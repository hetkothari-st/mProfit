# Launch scaling notes (1000-user launch)

What was changed (no new services, no new cost, no behaviour change):

| Change | Where | Effect |
|---|---|---|
| Vendor chunks (react, radix, icons, query, zod/decimal) | `apps/web/vite.config.ts` | Entry JS 890 KB -> 460 KB; library code stays cached across deploys |
| gzip for API JSON (SSE excluded) | `packages/api/src/index.ts` | Browser talks to the API origin directly, so nginx gzip never covered these |
| Bounded DB pool (default 20 web/all, 10 worker; `DB_POOL_SIZE`, `DB_POOL_TIMEOUT_S`) | `packages/api/src/lib/dbPool.ts` | Prisma's default is cores*2+1 of the HOST; can exceed Postgres `max_connections` (~100) |
| Queue concurrency env (`GMAIL_SCAN_CONCURRENCY`, `IMPORT_CONCURRENCY`, default 2 = old value) | workers | Tunable without a code change |
| `scripts/loadtest.mjs` | root | Ramp 25 -> 1000 virtual users against a local/staging API |

Already on main (no work needed): route-level lazy loading, nginx gzip + 1y asset cache, Redis-backed rate limits, `PROCESS_ROLE` split, Sentry, `/ready` healthcheck, core DB indexes.

## Owner decisions (cost-bearing, not done)
- Separate worker service: `railway-worker.toml` + `PROCESS_ROLE=worker` here and `PROCESS_ROLE=web` on the API. Adds a Railway service.
- API replicas: `PROCESS_ROLE=web` allows >1 replica. Adds cost.
- Check Postgres plan `max_connections` >= (API pool + worker pool + headroom).

## Staged launch
Invite in waves of 100-200. Gmail connect starts a whole-inbox scan; the queue runs 2 at a time, so a big wave simply queues (users wait) rather than overloading anything.

## Local load-test result (2026-12-03)
Single `PROCESS_ROLE=web` process, local Postgres + Redis, one user with empty portfolio (so real data will be heavier), load generator on the same machine. 6 read endpoints, ~1 request/s per virtual user.

| Users | req/s | p50 | p95 | p99 | 5xx |
|---|---|---|---|---|---|
| 50 | 93 | 9 ms | 17 ms | 23 ms | 0 |
| 250 | 435 | 43 ms | 146 ms | 254 ms | 0 |
| 500 | 442 | 461 ms | 1.3 s | 1.5 s | 0 |
| 1000 | 460 | 1.2 s | 3.5 s | 3.9 s | 0 |

One process saturates near 450 req/s. Real users send far less than 1 req/s each, so 1000 registered users is well inside this, but a launch-day burst of 1000 *simultaneous* active users on a single process would feel slow (seconds). Adding API replicas (`PROCESS_ROLE=web`) is the lever if that happens; it costs money, so it is your call.
