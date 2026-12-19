# Hafletna security operations

## Before rollout

Deploy the API, web client and Scanner together. Existing website and Scanner tokens need a new login. Plan the change outside gate operations. Upload queued offline admissions before upgrading or revoking a phone. Keep an independently provisioned recovery administrator available.

1. Isolate staging and production databases, queues, OAuth clients, Stripe accounts or modes, Cloudinary folders and API credentials. Generate fresh secrets in the deployment secret manager. Update consumers, verify access and revoke the previous values. Replacing JWT_SECRET ends existing sessions. Keep all secrets out of version control, logs, support tickets and client builds.
2. For each admin, generate a unique random 20-byte secret using a trusted authenticator provisioning service. Supply its uppercase 32-character unpadded Base32 value to that person through a private enrollment channel. Configure TOTP with SHA-1, six digits and a 30-second period. Set MFA_SECRETS in the server secret manager to a JSON object keyed by the exact lowercase user UUID. Each value is that user's secret. Never reuse a seed. Keep servers time-synchronized. Redeploy all replicas and test both password and Google sign-in.
3. Production admins without a configured seed have no protected access. Provision a user before promoting them. An entry also enables MFA for a customer or a development account. Enrollment and recovery are operator-managed. After identity verification, replace the lost seed on all replicas and revoke the user's sessions. Verification lasts eight hours for reads and five minutes for writes. A used code cannot be used again. Wait for the next code if challenged again.
4. Set NODE_ENV=production, PAYMENT_PROVIDER=stripe and matching Stripe secret, publishable and endpoint webhook keys. Use test keys for staging. The validator accepts both matching modes. Check the dashboard mode and account before enabling real checkout. Exercise signed webhook delivery, retries, decline, cancellation, expiration, duplicate delivery, refund and reconciliation with the Stripe ledger.
5. Terminate TLS at a single trusted proxy. Block direct public API access, replace forwarding headers at the proxy and send X-Forwarded-Proto with value https for HTTP and WebSocket upgrades. Set FRONTEND_URL, GOOGLE_CALLBACK_URL, VITE_API_URL and EXPO_PUBLIC_API_URL to the correct HTTPS endpoints. Verify deployed framing, CSP and HSTS headers. Serve the website with the headers from Frontend/vite.config.ts. Test cookies and cross-origin write rejection from the deployed domains.
6. Use rediss with an isolated Redis instance, TLS verification, private ACLs, persistence and no eviction. Lost Redis state can remove revocations and counters. Both Postgres URLs need sslmode=require and sslaccept=strict. Install the correct trust chain. Restrict network access and keep migration privileges separate from the app role. Review public schema grants and RLS for all Supabase API-exposed tables. Disable the Data API if unused. Restrict Cloudinary presets, folders and resource types. Disable unsigned uploads unless independently required.
7. Test the release checks workflow on a pull request. Require successful checks in branch protection. The integration job creates and drops a disposable localhost database and starts isolated Redis and SMTP capture. It covers duplicate payment notifications, concurrent seat holds and refund requests, password invalidation and ticket transfers. It uses simulated payments. Run separate staging acceptance tests with actual providers.

## Gate operations

Sign in on each phone with a real assigned staff account. Match the pending reference displayed on the phone with the entry under Admin > Gate staff > Scanner devices. Verify the physical phone and staff member before activating. Refresh and sign in again. Check event access, QR, duplicate scan, manual admission and offline sync on physical devices. Revoke a test device, check denial, reactivate it and verify a fresh login is required.

Approval binds an installation identifier and activation time to a staff session. It does not attest hardware. Offline phones cannot receive immediate revocations. Remove a lost or revoked device from service, block affected staff, and reconcile unsynced admissions manually. Require online admission when immediate revocation matters.

## Monitoring and incident response

Configure ALERT_WEBHOOK as a private HTTPS endpoint that accepts JSON with service, event and time. Each process limits each signal to one per minute. Delivery is best effort. Test the receiver and escalation rota in staging. Collect structured logs in restricted storage. Monitor /ready for database and Redis availability, /health for process availability and /api/gate/ping for routing. Monitor externally so outages are detected even when the API cannot send alerts. Alert on repeated 401, 403, 429 and 5xx responses, payment discrepancies, queue failures and missing heartbeats. Avoid logging URLs with query strings, cookies, bodies or authorization headers.

During an incident, record UTC timestamps, scope and request IDs. Restrict affected routes, pause payments or admission as appropriate, preserve redacted evidence, revoke accounts and devices and rotate affected credentials. Reconcile Stripe transactions, tickets and scans before reopening. Restore an encrypted backup into an isolated database and verify counts, permissions and transaction consistency. Record recovery time and data loss. Obtain owner sign-off before switching traffic. Review access monthly and after staffing changes. Arrange an independent assessment before commercial launch.

## Privacy and retention

Production AI is disabled unless ENABLE_AI=true. Before enabling it review external model processing, voice consent, customer data minimization, tool permissions, provider retention, quotas and deletion. Keep it off until approved. Completed email jobs are removed. Failed jobs are limited to 100 and use a one-day age limit applied during queue cleanup. Restrict queue access because messages can contain codes. Protect guest manifests on phones and clear them after operations. Establish approved retention and deletion periods for audit records, backups, payment records and logs with the project owner. Verify deletion and restore procedures before public use.

## Follow-up controls

### Supabase

The approved restrictions have already been applied to the configured shared project. [Restriction SQL](Backend/security/restrict-supabase.sql) expects the original December permission baseline and stops if it has changed. Do not run it again on the hardened tables. [Emergency rollback](Backend/security/rollback-supabase.sql) restores broad public-role grants and disables RLS. Use only with explicit authorization after reviewing current grants and policies. It intentionally refuses to run if policies have subsequently been added.

Before replacing the server login, test [runtime-role.sql](Backend/security/runtime-role.sql) in staging. Use the migration administrator to provision the group and a separate private login with membership only in that group. Give the application DATABASE_URL for the new login. Keep DIRECT_URL for controlled migration jobs. The current environment validator still expects DIRECT_URL so use the runtime URL there in the web process and inject the migration URL only for migration jobs. Verify that the app login cannot bypass RLS or access migration history. The application remains responsible for customer authorization. Review future migrations for explicit RLS, grants to server roles and revocation of any Supabase defaults.

The development URLs use an absolute sslcert path to [Supabase Root 2021 CA](Backend/security/supabase-root-2021.crt). Set the correct path on every deployment host. The public certificate came from [Supabase's distribution](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt). Confirm the current project CA in the [Supabase TLS guide](https://supabase.com/docs/guides/platform/ssl-enforcement) before rollout. Keep strict verification enabled.

### Administrator pairing

For a new admin, run `npm run mfa:setup` from Backend. It creates the secret, pairs the phone and saves the MFA_SECRETS value to the Git-ignored Backend/.env.mfa.json. Paste that into the server secret manager and delete the file. To pair again with an existing secret, use the helper below.

On a private terminal with the operator's secret manager injecting MFA_SECRETS, run `node security/enroll.cjs <account-uuid>` from Backend. Inject only the intended pairing entry into this process. The QR contains the secret. Do not record the terminal or screen. The helper checks a code locally without changing the server. Use a fresh code to test the deployed login. Keep a separate recovery operator.

### AI privacy review

- ENABLE_AI controls production AI availability. AI_PRIVATE_RECORDS defaults to false in all environments. With it disabled, both typed and voice requests receive visitor tools even when the caller is signed in. Direct private tool calls also fail. Enabling private records can send names, emails, phones, attendee details, orders, transfers and refunds to Gemini. Review consent and provider retention first.
- A visitor can still type or speak personal information. The browser keeps chat history in memory and includes recent turns with each request. Gemini receives model inputs and voice audio when enabled. A one-time voice ticket expires after 60 seconds. Voice sessions have a ten-minute limit. These limits do not define provider retention.
- AI_MOOD_ANALYTICS defaults to false. If enabled, the application stores mood, asker category, language, topic, optional event and timestamp. The reporting window is not a deletion policy. Existing rows were left untouched. Before enabling storage, approve a retention schedule and implement deletion and backup handling.
- Keep monitoring destinations and signing secrets separate between environments. For Stripe, register the deployed test webhook and use its endpoint secret. The temporary CLI signing secret is not valid for that endpoint.
