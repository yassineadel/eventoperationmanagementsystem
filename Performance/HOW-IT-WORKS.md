# How the Performance Lab works

This explains what happens from the moment you press **Run test** to the numbers on the screen: how the test generates traffic, how it fetches data from the database and through the API, and how to read the results. For setup and commands, see [README.md](README.md).

---

## 1. The big picture

```mermaid
flowchart LR
    subgraph Browser["Your browser · http://localhost:5190"]
        D["Dashboard<br/>(React + Vite)"]
    end
    subgraph Runner["Runner · 127.0.0.1:4100 (Node)"]
        S["server.mjs<br/>HTTP + live stream"]
        E["engine.mjs<br/>virtual users + timing"]
        DB["db-suite.mjs"]
        API["api-suite.mjs"]
    end
    subgraph Backend["Hafletna Backend"]
        SVC["Services<br/>events / venues"]
        X["Express API<br/>localhost:3000"]
        P["Prisma client<br/>+ connection pool"]
    end
    PG[("Supabase Postgres<br/>via session pooler")]
    R[("results/*.json")]

    D -- "/runner/* (Vite proxy)" --> S
    S -- "Server-Sent Events: tick every second" --> D
    S --> E
    E --> DB --> SVC
    E --> API -- "HTTP GET" --> X --> SVC
    SVC --> P --> PG
    S -- "saves every run" --> R
```

There are three parts:

| Part | Where | Job |
|---|---|---|
| **Dashboard** | `src/`, Vite on port 5190 | Lets you choose a test, shows live charts, results, history and comparisons. It never touches the database. |
| **Runner** | `runner/`, Node on 127.0.0.1:4100 | Generates the traffic, measures every call, streams live numbers and saves the results. |
| **Hafletna Backend** | `../Backend` | The real code under test. The runner uses its services directly (DB suite) or calls its HTTP API (API suite). |

**Why the runner is separate from the browser.** A browser can't open a database connection, and it sends at most about 6 requests at a time to one host. To simulate 1,000 people arriving together, the load must come from Node, which has neither limit.

**How the dashboard talks to the runner.** Vite forwards every request under `/runner` to `127.0.0.1:4100`, so everything comes from one origin:

| Runner endpoint | Used for |
|---|---|
| `GET /status` | Database host (masked), pooler mode, connection limit, whether the API is online, whether the rate limiter is skipped |
| `POST /runs` | Start a run (suites, levels, or a pool sweep). Refuses without the "not production" confirmation, or if `NODE_ENV=production` |
| `GET /stream` | Server-Sent Events: `start`, `phase`, `tick` (once a second), `level-done`, `done` |
| `POST /runs/stop` | Stop after the requests in flight finish |
| `GET /runs`, `GET /runs/:file` | Saved runs, for Results, History and Compare |

---

## 2. How the test generates traffic (the engine)

`runner/engine.mjs` is a small, dependency-free load engine.

### Virtual users in a closed loop
A **level** says how many virtual users run at once: Normal 1, Low 5, Heavy 500, Spike 1,000. Each virtual user is a loop:

```
while time is not up:
    pick the next scenario
    start a timer
    run the scenario (await the full answer)
    stop the timer and record the time, or the error
```

A user sends its next request **as soon as the previous one returns**, with no pause in between. This is a *closed-loop* test: if the server slows down, users wait longer and fewer requests are sent. Throughput (req/s) therefore shows how much work the system *can* do, and latency shows how long each person waits for it.

### Every scenario under load at the same time
User *n* starts with scenario *n*, then goes round them in order (user 0: A B C D E A…, user 1: B C D E A B…). At any moment every scenario is running, just as on a real site, where some people browse the listing while others open an event.

### Warm-up, then measurement
- **Warm-up (5 s, not counted).** The database wakes up, Prisma opens its connections, and ts-node has already compiled the code. Without this, the first slow seconds would distort the results.
- **Measurement.** Low, Heavy and Spike run for **30 s**. Normal runs a fixed **50 requests per scenario**, one at a time, because "one visitor on a quiet day" is about single-request speed, not duration.
- **Timeout.** A call that takes more than **15 s** counts as an error (`Timeout >15s`). A visitor would have given up long before that.

### What is recorded
For every call: how long it took (`performance.now()`, sub-millisecond precision) and whether it failed. From these:

| Number | Meaning |
|---|---|
| **Median (p50)** | Half the requests were faster than this: the *typical* experience |
| **p95 / p99** | 95% / 99% were faster: what the unluckiest 1 in 20 / 1 in 100 people feel. Users judge a site by these |
| **req/s** | Completed requests per second, across all users |
| **Errors** | Grouped by cause, e.g. `Pooler refused: max clients reached`, `Prisma pool timeout`, `Timeout >15s`, `HTTP 429` |
| **Timeline** | The same numbers for every second, which is what the live chart draws |
| **Apdex** | The industry user-satisfaction index, 0 to 1, with T = 300 ms: a call under 300 ms *satisfies*, under 1.2 s is *tolerated* (counts half), slower or failed *frustrates*. 0.94+ is excellent |
| **Success %** | Calls that returned a good answer. Professional services aim for 99.9% |
| **Real visitors** | req/s × 10 s. A virtual user clicks again instantly; a real person reads for about 10 s first, so 1 req/s ≈ 10 people browsing at once |
| **Load generator** | The runner's own CPU and event-loop lag. Above 90% CPU or 50 ms lag the dashboard warns that part of the time is the tester queueing, so the server is *at least* as fast as shown |

### Grades: measured like a professional website
Every level gets a grade, and each level has a target it must reach (`src/format.ts`):

| Grade | Rule |
|---|---|
| **Excellent** | p95 < 300 ms, p99 < 1 s and no errors |
| **Good** | p95 < 1 s and errors < 0.1% (99.9% success) |
| **Poor** | slower than that, or more errors |
| **Breaking** | errors ≥ 5% or p95 > 10 s |

| Level | Users | Target |
|---|---|---|
| Normal, Low, Heavy | 1, 5, 500 | **Excellent** |
| Spike | 1,000 | at least **Good** |

These follow common industry targets for public APIs: about 300 ms at p95, 1 s at p99, and three nines of success. Google's PageSpeed guidance also asks for server response under 200 ms.

Percentiles use the **nearest-rank** method (sort the times; p95 is the value at position ⌈0.95 × n⌉). Errors are not part of the latency figures, which is why the **error %** must always be read next to them: a setting that refuses half its requests can show a "fast" median.

---

## 3. How the Database suite fetches data

The DB suite measures **pure database time**: no HTTP and no Express, only Hafletna's real query code talking to Postgres.

```mermaid
sequenceDiagram
    participant VU as Virtual user
    participant SVC as listEvents()<br/>events.service.ts
    participant PC as Prisma client
    participant POOL as Prisma pool<br/>(connection_limit = 15)
    participant SUP as Supabase<br/>session pooler
    participant PG as Postgres

    VU->>SVC: listEvents({})
    SVC->>PC: groupBy(category)
    PC->>POOL: borrow a connection (waits if all 15 are busy)
    POOL->>SUP: query
    SUP->>PG: query
    PG-->>VU: rows (≈ 74 ms round trip)
    Note over SVC: total = sum of the category counts<br/>(no separate count query)
    SVC->>PC: findMany(page) + venue + ticket categories
    Note over PC,PG: relationJoins: one SQL statement with JOINs,<br/>one round trip
    SVC-->>VU: { events, total, categoryCounts }
```

**How the runner reaches Backend code** (`runner/db-suite.mjs`):
1. It reads `Backend/.env` and refuses `NODE_ENV=production`.
2. It registers Backend's own `ts-node`, so the runner can `require()` the TypeScript services as they are, with no copies.
3. It loads `src/config/db.ts`, which is the **same Prisma client and connection pool** the API uses, with the same `DATABASE_URL`.
4. It finds one upcoming published event to use for the "event by id" scenario.

**Scenarios and the queries they run** (measured with Prisma's query log):

| Scenario | Backend function | Queries (round trips) | Baseline time |
|---|---|---|---|
| Round trip only | `SELECT 1` | 1 | **≈ 74 ms**: the network floor to Supabase |
| All venues | `getAllVenues()` | 1 (`venue.findMany`) | ≈ 77 ms |
| One event | `getEventById(id)` | **1** (was 3: event, venue, ticket categories now come in one JOIN) | **≈ 78 ms** (was ≈ 225) |
| Event listing | `listEvents({})` | **2** (was 5: category `groupBy`, then the page with venue and ticket categories joined) | **≈ 152 ms** (was ≈ 370) |
| Listing, most popular | `listEvents({ sort: 'popular' })` | **2** (was 5; loads every upcoming event and sorts in Node) | **≈ 156 ms** (was ≈ 380–440) |

The rule that explains every number: **time ≈ round trips × ~74 ms**. The database itself answers these small queries in about a millisecond. Almost all the time is the trip from this computer to Supabase in eu-west-1 and back, so the fastest way to speed up a page is to **make fewer round trips**, not to make Postgres faster.

---

## 4. How the API suite fetches data

The API suite measures **what a visitor actually waits for**: the whole HTTP request through Express.

```mermaid
sequenceDiagram
    participant VU as Virtual user (fetch)
    participant EX as Express · localhost:3000
    participant MW as Middleware
    participant C as events.controller
    participant S as events.service
    participant DB as Prisma → Supabase

    VU->>EX: GET /api/events
    EX->>MW: helmet → cors → json → cookies → rate limiter (skipped with PERF_TEST) → passport
    MW->>C: getEvents(req, res)
    C->>C: publicCache: is this page in memory?
    alt fresh, or stale (then one background refresh)
        C-->>VU: 200 gzip JSON from memory (≈ 1 ms)
    else first visit after a start or an admin edit
        C->>S: listEvents({ q, category, sort, page … })
        S->>DB: the same 2 queries as the DB suite
        DB-->>S: rows
        S-->>C: { events, total, … }
        C-->>VU: 200 gzip JSON, now cached
    end
```

| Scenario | Request | Adds on top of the DB suite |
|---|---|---|
| Health | `GET /health` | No database at all: **≈ 1 ms**, the floor for Express itself |
| Listing | `GET /api/events`, rotating through 4 real variants (page 2, price sort, one category) | Parsing query parameters, the cache, HTTP |
| Popular | `GET /api/events?sort=popular` | as above |
| One event | `GET /api/events/:id`, rotating through 3 events | as above |
| Venues | `GET /api/venues` | as above |

How the suite works (`runner/api-suite.mjs`):
- It uses undici's `request` with one keep-alive connection per user (several times lighter than `fetch`, so 1,000 users don't saturate the tester), sends `accept-encoding: gzip` like a browser, and **reads the whole response body** before stopping the timer, so download time counts.
- It only targets `localhost`. Load testing a server you don't own isn't allowed.
- It probes `/health` first, which never opens a database connection, to check that the backend is up and whether the rate limiter is active.
- **The rate limiter must be skipped** (`PERF_TEST=true`). All virtual users share one IP, so the normal limit of 3000 requests per 15 minutes would otherwise turn Heavy and Spike into a test of HTTP 429s. The flag is ignored when `NODE_ENV=production`.

Without the cache, `/health` takes about 1 ms, so the API timings were almost exactly the DB timings: **Express adds only a few milliseconds**, and the database round trips were the whole story. That is why the cache (section 5) changes everything for public pages.

---

## 5. Connections, pools and why traffic makes things slow

### The chain every query goes through

```mermaid
flowchart LR
    Q["Query"] --> PP["Prisma pool<br/>connection_limit"]
    PP --> SP["Supabase pooler<br/>(session, port 5432)"]
    SP --> PS["Supabase pool size<br/>= real Postgres connections"]
    PS --> PG[("Postgres")]
```

- **`connection_limit`** (in `DATABASE_URL`): how many connections *this process's* Prisma opens. When all are busy, the next query waits, for up to `pool_timeout` (20 s) and then fails with `Prisma pool timeout`.
- **Supabase pool size** (Dashboard → Database → Settings → Connection pooling): how many real Postgres connections the pooler keeps. On the session pooler, **every client connection takes one**, and it refuses clients beyond that with `max clients reached`.

### Little's law: why throughput is capped
With *N* connections each busy for *t* seconds per query, at most **N ÷ t** queries finish per second, however many people are waiting.

- Baseline: 5 connections ÷ ≈ 0.23 s per request ≈ **22 req/s**. The lab measured 20–22 req/s at 5, 100 *and* 250 users. Once 5 people are browsing, everyone else queues, so the median went from 229 ms to 3.2 s at 100 users.
- The more connections, the more requests run at once, until the database's own limit is reached.

### What the pool sweep found (100 users, Database suite)

| Pooler · connections | req/s | Median | p95 | Errors |
|---|---|---|---|---|
| Session · 5 (old setting) | 19.7 | 3.25 s | 8.90 s | 0% |
| Session · 10 | 37.8 | 1.76 s | 5.00 s | 0% |
| **Session · 15 (new setting)** | **58.5** | **1.12 s** | **2.93 s** | **0%** |
| Session · 30 / 60 / 100 | 67–85 | (misleading) | - | 13–39% refused |
| Transaction · 5 … 100 | 6–13 | 5–9 s | 11–14 s | 8–54% timeouts |

What this shows:
1. **The real limit is Supabase's pool size of 15.** Asking Prisma for more than 15 on the session pooler doesn't add capacity. Supabase refuses the extra clients, and those failed requests are the "fast" ones that flatter the median.
2. **The transaction pooler is slower at every size.** It doesn't keep prepared statements between transactions, so Prisma must run in `pgbouncer=true` mode, which turns each query into about 5 round trips (≈ 384 ms instead of ≈ 75 ms for `SELECT 1`). Without that mode, 268 of 300 concurrent queries failed with prepared-statement errors.
3. **So the app uses the session pooler with `connection_limit=15`**, the most connections Supabase gives, and 3× the old throughput.

### Pool change, before and after (API suite, on the earlier levels Heavy 100 and Spike 250)

| Traffic | req/s | Median | p95 | Errors |
|---|---|---|---|---|
| Normal · 1 user | 4.5 → 4.2 | 226 → 232 ms | 398 → 496 ms | 0 → 0% |
| Low · 5 users | 22.7 → 20.1 | 227 → 238 ms | 391 → 481 ms | 0 → 0% |
| **Heavy · 100 users** | **22 → 61** | **3.67 s → 1.29 s** | **8.3 s → 3.3 s** | 0 → 0% |
| **Spike · 250 users** | **23 → 56** | 4.05 s → 3.73 s | **13.0 s → 8.3 s** | **40% → 0%** |

Saved as the runs *Baseline* and *Session pooler 15 connections*; open them in **Compare**. Quiet-traffic numbers barely move (one visitor never waited for a connection; differences of ±20 ms are normal network variation). Under load the site serves almost 3× more people and **no longer fails at 250 users**.

**The 15 are shared by everything.** The running backend, a migration, a seed script and the lab's DB suite all draw from the same pool. That's why the runner releases its connections after every DB step, and why a migration should be run with the backend stopped (or with a smaller limit). It also explains a small number of `max clients reached` errors (≈ 4%) in the DB suite at Heavy and Spike when the backend is running at the same time: its background workers (hold expiry, payments, email) keep a few of the 15 connections. The API suite, where the backend owns the pool as it does in production, had none.

### What we optimised, and how much it helped (Heavy 500, Spike 1,000)
Even at 1 round trip, 15 connections serve at most about 200 queries a second (Little's law), and 500 impatient users need thousands. So two changes were made, each measured on its own.

**1. Fewer round trips** (`events.service.ts`, `prisma/schema.prisma`):
- The listing's `count` query is gone; the total is the category counts added up.
- Prisma's `relationJoins` loads venue and ticket categories in the same SQL statement.
- Listing 5 → 2 trips, event page 3 → 1. Database suite, runs *Before optimisation (database)* → *After fewer round trips (database)*:

| Traffic | req/s | Median | p95 | Errors |
|---|---|---|---|---|
| Normal · 1 user | 4.4 → 9.0 | 225 → **80 ms** | 386 → **166 ms** | 0 → 0% |
| Low · 5 users | 21.6 → 43.5 | 225 → **80 ms** | 385 → **184 ms** | 0 → 0% |
| Heavy · 500 users | 64 → **135** | 4.68 → 2.63 s | 13.8 → 5.3 s | 0 → 0% |
| Spike · 1,000 users | 74 → **133** | 6.40 → 5.36 s | 13.0 → 10.7 s | **46% → 0%** |

Every page is 2–3× faster on a quiet day and the database serves twice as many people, but no database setup can serve 500 people at once in under 300 ms from this distance.

**2. A memory cache for public pages** (`Backend/src/utils/publicCache.ts`):
- The listing (15 s), event page (5 s) and venues (60 s) are the same for every visitor, so they are served from memory.
- **Single flight:** 1,000 visitors asking for an uncached page together share one query.
- **Stale-while-revalidate:** an expired page is still served instantly while one background refresh runs, so no visitor waits on the database.
- **Ready-made bytes:** gzip and an `ETag` are made once per refresh; a returning browser gets `304 Not Modified`.
- Any successful admin write under `/api/admin`, `/api/events`, `/api/venues` or `/api/ticket-categories` clears the cache (`app.ts`), so edits show at once.
- Holds and checkout never use it: a "remaining" count a few seconds old can never sell a ticket that isn't there.
- The responses also carry `Cache-Control: public, max-age=0, s-maxage=<TTL>, stale-while-revalidate=30`, so a CDN such as Cloudflare can answer spikes at the edge in production.

API suite, runs *Before optimisation* → *After cache*:

| Traffic | req/s | Median | p95 | p99 | Errors | Apdex | Grade |
|---|---|---|---|---|---|---|---|
| Normal · 1 user | 4.6 → 1,582 | 227 ms → **0.6 ms** | 389 ms → **0.9 ms** | 416 ms → 1.2 ms | 0 → 0% | 0.80 → **1.00** | Poor → **Excellent** |
| Low · 5 users | 23 → 6,750 | 227 ms → **0.6 ms** | 388 ms → **1.5 ms** | 453 ms → 2.2 ms | 0 → 0% | 0.80 → **1.00** | Poor → **Excellent** |
| **Heavy · 500 users** | 63 → **8,048** | 5.83 s → **59 ms** | 14.4 s → **88 ms** | 14.8 s → 103 ms | 7.9% → **0%** | 0.21 → **1.00** | Breaking → **Excellent** |
| **Spike · 1,000 users** | 73 → **8,183** | 5.45 s → **118 ms** | 12.6 s → **155 ms** | 13.2 s → 182 ms | 57% → **0%** | 0.18 → **1.00** | Breaking → **Excellent** |

8,000 req/s with a 10 s reading pause stands for **about 80,000 people browsing at the same time**. Both targets are met with room to spare: Heavy needed p95 < 300 ms (got 88 ms) and Spike needed p95 < 1 s (got 155 ms). At Heavy and Spike the load generator itself was at 92–106% CPU, so the server is at least this fast. The limit now is how fast one computer can *send* requests, not how fast Hafletna answers them.

Read these numbers honestly:
- They are measured on **localhost**. A real visitor also waits for the internet trip to the server (typically 20–100 ms in Egypt), which no backend change removes; a CDN in Cairo or nearby shortens it.
- They cover **public reads**. Logged-in pages, holds and checkout still go to the database every time, at the "fewer round trips" speeds above.

### Going further
- **Closer hosting:** deploy the backend in the same region as the database (eu-west-1). The ≈ 74 ms round trip becomes ≈ 1–2 ms, which speeds up everything the cache doesn't cover: sign-in, holds, checkout, admin.
- **A CDN** in front of the API, using the `Cache-Control` headers that are already sent.
- **More real connections:** raise the Supabase pool size or plan, then run the sweep again and set `connection_limit` to the new pool size.
- **Several backend processes** (Node `cluster` or more instances) once one CPU core is busy. Each has its own memory cache, so split `connection_limit` so all of them together stay within the pool.

---

## 6. The pool size sweep

**Run & watch → Pool size sweep** runs the **Database suite** once for every *pooler × connection limit* you pick, at Heavy and/or Spike, without changing `.env`:

1. For each setting, `withPool()` builds the same `DATABASE_URL` with a different port (5432 session / 6543 transaction, adding `pgbouncer=true` for transaction) and `connection_limit`.
2. The runner disconnects the previous Prisma client, clears Backend's modules from Node's `require` cache, and puts a new client on `globalThis.prisma`. `Backend/src/config/db.ts` reuses that global outside production, so the real services run on the new pool.
3. Each setting gets the usual warm-up and 30 s measurement, tagged with its pooler and limit.
4. The results page draws one chart per pooler and picks a **recommendation**: the *smallest* limit whose p95 is within 5% of the best p95 **with no errors**. Beyond that point, more connections only add load.

Run a sweep again whenever the Supabase plan or pool size changes.

---

## 7. Where results go, and safety

- Every run is saved to `results/<time>-<name>.json`: the plan, environment (masked host, pooler, limit), every level's totals, per-scenario numbers, error reasons and per-second timeline. **Export Markdown** in Results turns one into a report table.
- **Compare** puts two runs side by side (A = before, B = after) with green/red changes.
- The suites only **read**: nothing is created or changed.
- The runner listens on 127.0.0.1 only, refuses `NODE_ENV=production`, needs the "not production" confirmation, and only targets a local backend.
- Heavy, Spike and sweeps put real load on the database in `Backend/.env`. Use your development database.
