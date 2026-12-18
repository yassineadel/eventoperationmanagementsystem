# Hafletna security report

16 December 2026 · Branch `security/hardening-and-cleanup` · Compared with `main` at `73bd599`

For the December 18 changes and deployment requirements see [Security operations](SECURITY-OPERATIONS.md). The review below records the earlier baseline.

## Summary for release review

The clearest privacy issue was in password recovery. Someone could tell whether an email address was registered by comparing normal API responses. The API now returns the same status and message in both cases. Account controllers also used to expose unexpected service errors. They now send those errors to a generic handler.

The other major changes bind Google sign-in to the browser that started it, reject cross-origin cookie writes, validate booking data and process poster images on the server. The branch also preserves protections when public responses come from the performance cache.

**Verification** — All 33 checks in the two security scripts passed. The full local suites passed 286 tests, including those 33. The SQL and rendering checks found no confirmed SQL injection or cross-site scripting in the covered paths. Their coverage is limited to the examples and code patterns below.

**Before deployment** — Replace any credentials shared outside the secret store, confirm Stripe webhook delivery, and verify production headers and proxy settings. The [local verification record](LOCAL-TEST-RESULTS.md) distinguishes earlier sandbox exercises from this branch's automated checks. Production deployment and penetration testing were outside the review.

## Changes and evidence

The categories follow the [OWASP Top 10 for 2025](https://top10.owasp.org/2025/). Each row distinguishes changes made here from safeguards the project already had.

| Area | Previous behavior | Changes and checks |
| --- | --- | --- |
| A01 · Access control | Browser writes relied on CORS and existing authentication. Role and ownership checks already existed. | API writes carrying the website session cookie require the configured frontend origin. Tests cover origin rejection, native clients, current roles, blocked accounts, logout, customer-scoped orders and tickets, and chatbot tool permissions. |
| A02 · Configuration | Production URL settings accepted HTTP. Health output included the environment. | Production requires HTTPS for the frontend and Google callback. Health returns status alone. Vite development and preview responses add framing, content type, referrer and permissions policies. Production hosting needs equivalent headers. |
| A03 · Dependency integrity | The backend, frontend and scanner lockfiles included integrity metadata. | Added offline policy checks for HTTPS npm registry references and SHA-512 integrity fields in those three lockfiles. Installed files, dependency advisories and the Performance lockfile remain outside these checks. |
| A04 · Cryptography | JWT verification used library algorithm defaults. New passwords lacked an explicit bcrypt byte limit. | Restrict verification to HS256. Check account identifiers, issue and expiry times, and session type. New tokens include a random ID. New passwords are limited to 72 UTF-8 bytes, with tests for multibyte text. Existing passwords retain login compatibility. |
| A05 · Injection | Prisma already used tagged raw queries and React rendered the tested event text safely. The HTML lacked a script policy. The public cache serialized JSON separately. | Tests check Prisma parameter binding and direct raw query usage. Normal and cached JSON escape HTML-sensitive characters. English and Arabic event rendering, local chatbot links and CSV formula handling have regression tests. HTML restricts scripts to the app and Stripe.js. |
| A06 · Design | Password recovery disclosed account membership through its response. | Both normal paths return HTTP 200 and the same message. Only registered accounts receive mail. Timing and mail service failures may still differ. |
| A07 · Authentication | Google sign-in lacked an application-level state check. Web and gate tokens used different verification paths. | A random state value in a ten-minute HTTP-only cookie must match the Google callback and is then cleared. Web and gate sessions have separate claim rules and maximum ages of seven days and fourteen hours. Tests cover invalid claims, cross-role rejection and numeric verification codes. Legacy untyped web tokens remain valid until expiry. |
| A08 · Data integrity | The browser uploaded original poster bytes directly to storage. Stripe already verified signed webhooks. | The API now validates and re-encodes each poster before storage. The Stripe webhook retains raw bytes for signature verification. An offline test covers altered event data. Refund eligibility now uses the transaction holding the ticket lock. |
| A09 · Logging | API rejections lacked a shared record format. | Added request IDs and structured rejection records. Tests check that query strings and cookies stay out of these records. Central collection and alerting remain deployment work. |
| A10 · Error handling | Account controllers could expose exception messages. The API lacked a shared final JSON error handler. | Deliberate account errors retain user-facing messages. Unexpected exceptions reaching the handler get a generic response. Tests cover parser errors, oversized bodies and server failures. Controllers with independent error handling need separate review. |

## What the application rejects

### API and checkout

- [HTTP middleware](Backend/src/middleware/httpSecurity.ts) checks write origins, content type and JSON structure. A write without an Origin header can pass this check when it has no website token cookie and the browser has not marked it cross-site. Endpoint authentication and webhook signature checks still apply.
- [API setup](Backend/src/app.ts) limits ordinary JSON to 10 KiB and raw Stripe webhook data to 1 MiB. Ordinary API inputs reject file bodies, top-level arrays, reserved object keys, non-finite numbers, null bytes and excessive nesting.
- [Account schemas](Backend/src/modules/auth/auth.schemas.ts) and [booking schemas](Backend/src/modules/orders/booking.schemas.ts) enforce allowed fields and types. Booking checks include identifiers, positive quantities, attendee names and checkout retry keys. Sample carts cannot submit payments or open checkout through preview links.
- User text can contain ordinary punctuation and words used in SQL. The SQL control is parameter binding. The source check covers direct Prisma raw-query references in backend TypeScript. It cannot assess database grants, stored routines or every dynamic query. The rendering tests use React server rendering.

### Event posters

[Upload routes](Backend/src/modules/uploads/uploads.routes.ts) require an authenticated administrator for `POST /api/uploads/event-poster`. The [image processor](Backend/src/modules/uploads/poster.ts) checks the declared type, header, decoded format, dimensions and frame count.

| Control | Behavior |
| --- | --- |
| Accepted input | One raw JPEG, PNG or WebP, up to 10 MiB and 25 megapixels |
| Storage output | Fresh WebP within 2,000 pixels per side, oriented and stripped of source metadata |
| Resource limits | 12 requests per administrator per minute and two concurrent processing jobs per server process |
| Failure handling | Reject unauthorized, malformed, mismatched, truncated or oversized input. Return 503 when required storage configuration is missing. |

Tests verified conversion for all three formats and checked that rejected input triggered no mock storage calls. Pasted HTTPS poster links follow a separate path without image decoding. This feature provides image validation only. Malware scanning and external image host restrictions remain open.

### Logging, caching and rate limits

- The API supplies `X-Request-ID`. The `api_rejection` record includes the request ID, method, route pattern or fallback, status and an optional reason code. It covers 400, 401, 403, 413, 415, 422, 429 and server errors. These records omit bodies, raw URLs, query strings and cookies. A rejected request alone does not establish malicious intent.
- API responses default to `no-store`. The [public cache](Backend/src/utils/publicCache.ts) explicitly permits shared caching for public pages, preserves existing `Vary` fields, escapes JSON and omits cache keys and raw exceptions from refresh failure logs.
- Existing [rate limits](Backend/src/middleware/rateLimit.middleware.ts) cover authentication, email, chat and gate activity. The general production limit is 300 requests per 15 minutes per IP, with gate scans counted separately per staff member. Keep `PERF_TEST=false` for normal use. The performance bypass applies to the general limiter outside production only.

## Reproduce the checks

Use Node.js 24 with project dependencies installed and the Prisma client generated. Run each command in its listed directory. The security scripts use local handlers, fixtures and mock services. They require no live payments or hosted customer data.

| Directory | Command | Tests passed |
| --- | --- | ---: |
| Backend | `npm run test:security` | 29 |
| Backend | `node --test --require ts-node/register tests/public-cache.test.cjs` | 6 |
| Frontend | `npm test` | 231 |
| Performance | `npm test` | 16 |
| Repository root | `node --test scripts/prisma-client.test.mjs` | 4 |
| **Total** | | **286** |

The four cases run by `npm run test:security` in Frontend are included in its 231 tests. Backend and frontend builds, frontend lint and nine venue layout checks also passed. The Performance suite tests runner and grading logic. It does not measure production capacity.

Evidence is in the [access tests](Backend/tests/access.test.cjs), [HTTP tests](Backend/tests/http-security.test.cjs), [policy tests](Backend/tests/security-policy.test.cjs), [cache tests](Backend/tests/public-cache.test.cjs), [rendering tests](Frontend/tests/discovery-render.test.mjs), [chat tests](Frontend/tests/chatbot.test.mjs), [CSV tests](Frontend/tests/admin.test.mjs) and [poster tests](Frontend/tests/poster-upload.test.mjs).

## Remaining work at the time of the original review

1. **Credentials** — Rotate exposed database, Redis, JWT, mail, OAuth, payment, AI and image-storage secrets. Update private configuration and revoke old values. Plan for active sessions to end when signing keys change. Follow [OWASP secret lifecycle guidance](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).
2. **Deployment** — Confirm the canonical frontend origin, HTTPS, the one-hop proxy assumption and production response headers from [Vite configuration](Frontend/vite.config.ts). Framing protection requires HTTP headers. Check Stripe webhook delivery and retries independently of payment polling.
3. **Integration coverage** — Run disposable PostgreSQL and Redis integration tests, concurrent reservations and refunds, full Google sign-in, browser card entry, real microphone and physical scanner checks. Verify database privileges and backup restoration.
4. **Account and monitoring improvements** — Require administrator MFA, revoke existing sessions on password reset, review other loggers, centralize redacted records and alert on repeated rejections. Review external AI data sharing before enabling administrative chat on customer data.
5. **Ongoing verification** — Run the security scripts in CI, review dependency advisories, extend lockfile coverage to Performance and review external poster links. See OWASP guidance on [file uploads](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html), [SQL injection prevention](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html) and [cross-site scripting prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html).
