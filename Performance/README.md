# Hafletna Performance Lab

Measures how long Hafletna takes to read data on a quiet day and when traffic is heavy, live in an interactive dashboard. Every run is saved, so you can compare *before* and *after* an optimisation.

```
Performance/
  runner/        Node load runner (127.0.0.1:4100): engine, DB suite, API suite, HTTP + live stream
  src/           React dashboard (Vite, http://localhost:5190)
  results/       Every run as JSON: these are your saved tests (tracked in Git)
  tests/         Unit tests for the engine maths
  scripts/dev.mjs  Starts runner + dashboard together
```

## Run it

1. **Install once:**
   ```powershell
   cd Performance
   npm install
   ```
2. **For the API suite, start the backend with the rate limiter skipped.** Without this, 500 users hit the dev limit (3000 requests per 15 min per IP) within seconds, and Heavy and Spike would measure HTTP 429s instead of your database. Either set `PERF_TEST=true` in `Backend/.env`, or set it for one session only:
   ```powershell
   cd Backend
   $env:PERF_TEST="true"; npm run dev
   ```
   The flag is ignored when `NODE_ENV=production`. Set it back to `false` (or close that terminal) when you're done.
3. **Start the lab:**
   ```powershell
   cd Performance
   npm run dev
   ```
   Open **http://localhost:5190**.
4. In **Run & watch**: name the run (e.g. `Baseline`), pick suites and levels, tick the "not production" box, then press **Run test**. Latency and throughput stream in every second.
5. In **Results**, read the answer: quiet-day median vs heavy-traffic median, and how many times slower it gets. Per-scenario tables show which query is slow. Use **Export Markdown** for reports.
6. After changing code, run the same levels again with a new name (e.g. `After parallel queries`). In **Compare**, mark the old run **A** and the new one **B**. Green means faster, red means slower.

**How it works in depth:** the engine, how each suite fetches data, the connection pool and what the numbers mean are all in **[HOW-IT-WORKS.md](HOW-IT-WORKS.md)**.

## Pool size sweep

In **Run & watch**, choose **Pool size sweep**, then pick poolers (Session 5432 / Transaction 6543), connection limits and Heavy and/or Spike. The DB suite runs once per setting without touching `.env`, and Results shows a chart per pooler plus a **recommendation**: the smallest error-free limit within 5% of the best p95. Put that setting in `Backend/.env` (`DATABASE_URL` port and `connection_limit`) and restart the backend. Stop the backend during a sweep: the session pooler's connections are shared by every process.

## What is measured

| Suite | How | Answers |
|---|---|---|
| **Database** | Loads the Backend's real services (`listEvents`, `getEventById`, `getAllVenues`) with its Prisma client and `Backend/.env`, plus a `SELECT 1` ping | Pure query time, including the network trip to the database |
| **API** | HTTP `GET /health`, `/api/events`, `/api/events?sort=popular`, `/api/events/:id`, `/api/venues` against the local backend | What a visitor actually waits for |

`SELECT 1` and `/health` are the floor: the round trip with no real work. Whatever a scenario takes above that is query and processing time.

| Level | Users at once | Length |
|---|---|---|
| Normal | 1 | 50 requests per scenario |
| Low | 5 | 30 s (+5 s warm-up, not counted) |
| Heavy | 500 | 30 s (+5 s warm-up) |
| Spike | 1,000 | 30 s (+5 s warm-up) |

Each virtual user sends its next request as soon as the last one returns, so this is a closed-loop test: when the server slows down, throughput drops and latency rises.

**Reading the numbers**
- **Median (p50):** a typical request. **p95 / p99:** the slowest 5% / 1%, which is what unlucky visitors feel.
- **req/s:** requests completed per second, across all users.
- **Errors:** grouped by cause, e.g. `Prisma pool timeout` (all database connections busy for 10 s) or `HTTP 429`.
- **Apdex** (T = 300 ms) scores user satisfaction from 0 to 1. **Real visitors** = req/s × 10 s of reading time.
- **Grades, measured like a professional website:** Excellent (p95 < 300 ms, p99 < 1 s, no errors), Good (p95 < 1 s, errors < 0.1%), Poor, or Breaking (errors ≥ 5% or p95 > 10 s).
- **Targets:** Normal, Low and Heavy must be Excellent; Spike at least Good. The Results page shows a scorecard with Pass or Miss per level.
- If the load generator itself is busy (CPU ≥ 90% or event-loop lag ≥ 50 ms), the dashboard warns: the server is then at least as fast as shown.

**Latest result** (runs *Before optimisation* → *After cache*, API suite): Heavy 500 users p95 14.4 s → **88 ms**, Spike 1,000 users p95 12.6 s → **155 ms**, 0 errors, about 8,000 req/s. See [HOW-IT-WORKS.md](HOW-IT-WORKS.md) §5.

## Safety

- Read-only: no rows are created or changed.
- The runner refuses `NODE_ENV=production`, the API suite only targets `localhost`, and the runner listens on `127.0.0.1` only.
- Heavy and Spike put real load on whichever database `Backend/.env` points to. Use your development database only.

## Tests

```powershell
npm test        # engine: percentiles, timeline, error grouping, quotas, stop
npm run build   # type-check + production build of the dashboard
```
