# Hafletna security status

**18 December 2026 · Security update for main based on a3420f7**

## Release decision

The team has implemented and locally tested the main application safeguards from the December review. The evidence supports a **restricted graduation demo** after configuration and device checks. **Public launch, real payments and live admission still need approval** based on the outstanding checks below.

The original assessment reviewed commit `d6bfdf5`. The first hardening pass, `42b6940`, is already in main. This update includes the follow-up changes, tests and GitHub Actions workflow. Application deployment is unverified. The shared Supabase permission change was applied separately. This report covers defensive engineering and functional tests. The original Codex Security scan did not finish, and no independent penetration test was performed.

## Summary for the team

| Area | Verified outcome | Remaining decision |
|---|---|---|
| Database access | All 22 shared tables have row-level security enabled. Direct grants for both client roles fell from 22 tables to zero. | Move the API off the owner login. |
| Sign-in and admission | Browser MFA, session revocation and gate API checks passed. | Pair real administrators and test physical phones before rollout. |
| Payments | Test-mode payment, refund and signed event delivery succeeded. | Register the deployed webhook and test card entry end to end. |
| Quality checks | 313 passing checks across three suites, plus separate browser and alert checks. | Confirm CI and staging results before release. |

**Deployment impact.** Existing sessions need fresh sign-in. Deploy the API, web client and Scanner together. Provision administrator authenticators before switching production traffic. Sync offline admissions before changing device approvals.

## Follow-up verification on 18 December

**Shared Supabase permissions changed with approval.** Before the change all 22 public tables had RLS disabled. The anon and authenticated roles had direct read and write grants on every table. We inspected access metadata only. We did not establish that the Data API was enabled or that anyone had accessed the records.

After testing an exact permissions rollback locally, we applied [the restriction script](Backend/security/restrict-supabase.sql) to the configured shared project. A separate query confirmed that all 22 tables now have RLS enabled and neither role has the checked table privileges. Direct clients relying on these grants will lose access. New tables do not inherit these safeguards automatically.

The current backend database role still owns all tables and can bypass RLS, create databases and create roles. We tested [a narrower group role](Backend/security/runtime-role.sql) with a separate local login. It passed all 28 integration checks with no migration-table access. It has not been installed in the shared database. The group trusts backend authorization across application rows. It does not implement per-customer database isolation.

Both local Prisma URLs were updated to require strict TLS with the Supabase root certificate. The configured Redis endpoint responded over TLS. This establishes the client connection to the Supabase pooler. PostgreSQL reported no TLS for its own session behind the pooler. Internal transport and network restrictions still require provider confirmation. The vector extension was installed on the shared database. No AI processing was run there.

A cold copy of the isolated local PostgreSQL test cluster started on a second port. The restored snapshot matched all 1,484 synthetic rows across 22 tables, including table access metadata. During the role and restore checks the local knowledge table used a placeholder without vector operations. This exercise does not verify Supabase backup scheduling or recovery.

Stripe test mode accepted a synthetic Visa payment and a full refund. Repeating the refund with the same idempotency key produced one refund. The first CLI webhook attempt did not complete. A second attempt using the application adapter received and verified a signed event through a temporary Stripe CLI listener. The payment was refunded. No real cards were used. The Stripe test account reported zero registered endpoints. A deployed webhook and browser card entry still need validation.

Cloudinary reported no upload presets. The local workflow passed actionlint. The admin enrollment helper generated a synthetic QR and rejected noninteractive use. Actual administrators still need to pair privately. Text and voice private-record tools now require a separate opt-in. Mood storage is also opt-in. See [security operations](SECURITY-OPERATIONS.md) for details.

## What changed

| Area | Safeguards implemented | Evidence and limits |
|---|---|---|
| Account access | Password recovery gives the same public response for known and unknown addresses. Google sign-in uses browser-bound state. The API checks current account roles, blocks and ownership. | Local tests covered account recovery, access decisions, logout and the Google redirect. The Google callback with a real account remains unverified. |
| Administrator MFA | Production admins must have a provisioned authenticator. Codes are single-use. Verification lasts eight hours for reads and five minutes for writes. Configured customers can also use MFA. | Chrome login and replay rejection passed locally. Enrollment and recovery require an operator. Production admins without a seed cannot access protected features. |
| Sessions | Password changes and resets invalidate earlier website sessions. Admins can sign users out across devices. Blocking accounts and changing roles trigger revocation. Website and Scanner tokens are checked separately. | Local tests covered password changes, resets, session revocation and blocked staff. Deployment will require fresh logins. |
| Browser and API requests | Cookie-authenticated writes require the trusted frontend origin. Input checks reject unexpected fields, unsafe structures and invalid booking data. Error responses hide internal details. Private API responses use cache controls. | CSRF protection uses server-side origin validation. No separate CSRF token was added. Production proxy and browser behavior still need verification. |
| Payments and ticketing | Production startup requires Stripe with matching key modes and a webhook secret. The simulator route is disabled in production. Checkout, ticket issuance, transfers and refunds include duplicate and ownership checks. | Simulated checkout, declines, duplicate notifications, payment recovery, concurrent reservations and refunds passed. Local Stripe signature tests used generated events. Matching test keys are allowed for staging. |
| Scanner | Staff sign-in registers pending devices. Admins can approve and revoke devices from Gate staff. Requests check staff access, device identity and activation time. Approval changes have audit records. | API tests covered activation, guest lists, repeated offline sync, manual admission, QR admission and revocation. Disconnected phones receive revocation only after reconnecting. Device IDs do not prove hardware identity. |
| Uploads and demo data | Admin-only poster uploads check image data, size and format and re-encode images before storage. Production restricts sample routes, synthetic accounts and known demo staff names. | Local upload checks passed. Cloudinary restrictions and production data separation require provider review. |
| Transport and rate limits | Production requires HTTPS for API requests, secure voice upgrades, encrypted Redis and PostgreSQL configuration, and shared Redis request limits. | Two limiter instances shared counters in the local Redis test. Live certificates, proxy trust and network permissions remain unverified. |
| Monitoring and privacy | Structured admin and rejection logs, readiness checks, security emails and optional HTTPS alerts were added. Email job retention was reduced. Production AI requires explicit enablement. | Local SMTP and HTTPS capture verified delivery, alert fields and throttling. External monitoring, AI data handling and retention policies need approval. |
| Dependencies and CI | Updated dependencies and added a workflow for builds, tests, linting, runtime dependency audits and a disposable database integration job. | Runtime audits reported zero known advisories in Backend, Frontend, Scanner and Performance at the time checked. Check the GitHub Actions run for the release commit before deploying. |

## Test record

| Check | Result |
|---|---|
| Backend automated suite | 53 passed |
| Frontend automated suite | 232 passed |
| Final local integration run | 28 passed, 0 failed. The runner exited successfully. |
| Separate Chrome checks | Customer login and ticket page, admin MFA and Scanner management page passed. |
| Separate HTTPS alert check | Four event types reached a local receiver. Duplicate suppression and payload fields passed. |
| Build and static checks | Backend and frontend built. Scanner type-check and lint passed. |

The 28 integration checks comprised 21 repository smoke checks and seven additional local checks. The Chrome and alert checks ran separately. These runs overlap in coverage. The initial local harness used disposable PostgreSQL 16, Redis, synthetic accounts, captured email and simulated payments. It omitted the pgvector knowledge migration from a temporary copy. The repository migration remains intact. The temporary services were stopped.

Three smoke-test assumptions were corrected. The venue test now compares the catalog with the seeded layouts. The ticket email test uses a reserved address that reaches the local mail capture. The payment recovery test reads the database before the worker runs because the order API can reconcile a payment immediately.

## Remaining release checks

| Priority | Action | Evidence needed |
|---|---|---|
| Before deployment | Review the changes and confirm the workflow passes with pgvector. Provision admin authenticators and recovery access. Rotate previously shared credentials and isolate staging from production. | Successful CI run, verified admin login and confirmation that old credentials are revoked. |
| Before public access | Switch to a dedicated application login, check new-table defaults and Data API settings, verify network controls, restore a managed backup and confirm Redis persistence, deployed headers, proxy behavior and Cloudinary restrictions. | Staging configuration review and a successful restore drill. |
| Before real payments | Complete Google sign-in, Stripe test-mode card entry, webhook retries and refund reconciliation using the deployed endpoints. Confirm the intended live account and key mode. | Provider records match orders, tickets and refunds. |
| Before live admission | Test physical phones, camera scanning, offline queues, reconnects and revocation. Reconcile queued admissions before upgrades. | Recorded device acceptance test and an offline incident procedure. |
| Before commercial use | Connect external alerts, test escalation, approve retention and AI processing, schedule access reviews and obtain an independent security assessment. | Named owners, alert receipts, approved policies and assessment results. |

## Supporting files

- [Earlier security review](SECURITY-REVIEW.md)
- [Deployment and incident response guide](SECURITY-OPERATIONS.md)
- [Integration smoke tests](Backend/tests/integration-smoke.cjs)
- [GitHub Actions release checks](.github/workflows/security.yml)
