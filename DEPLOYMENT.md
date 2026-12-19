# Deploy Hafletna for free (Render + Vercel)

A free deployment for demos and testing: the API on **Render**, the website on **Vercel**, Redis on
**Upstash**, email through **Mailjet**, and the current Supabase dev database. Payments run in **Stripe test mode**, so no real
money is taken.

```
 browser ──► https://<your-site>.vercel.app ──/api/*──► https://hafletna-api.onrender.com ──► Supabase (dev DB)
 scanner app ───────────────────────────────────────────►  (same API)                     └─► Upstash Redis
```

The website passes every `/api` request through Vercel to Render. To the browser the API lives on the
website's own domain, so the sign-in cookie is a first-party cookie and works in every browser,
Safari included. Voice chat connects straight to Render (it signs in with a one-time ticket, not
the cookie).

## What the free plans mean

| | Limit | What you notice |
|---|---|---|
| Render free web service | Sleeps after 15 minutes without requests | The first visit after a quiet spell takes about a minute. Background jobs (reservation expiry, emails) pause while it sleeps and catch up when it wakes. |
| Vercel Hobby | Personal, non-commercial use | Nothing for a demo. |
| Render free, email | Ports 25, 465 and 587 are blocked | Gmail can't be used directly, so email goes through Mailjet on port 2525. |
| Mailjet free plan | 200 emails a day | Codes, tickets and invitations all count. Sending 150 invitations leaves only 50 for everything else that day. |
| Upstash free Redis | A monthly command allowance | Check the usage page in Upstash after a few days. The background queues use Redis even when idle. |
| Supabase (current dev DB) | Pool of 15 connections, shared | Render uses 5, which leaves 10 for your laptop, Zeyad and the seed scripts. |

## Before you start

The code must be on GitHub first. Render and Vercel build from the repository, not from your
laptop, so commit and push the changes to `main`.

You need: a GitHub account with access to the repository, your Stripe **test** keys, and the
Supabase, Cloudinary and Google sign-in values from your local `Backend/.env`.

## 1. Redis on Upstash

1. Sign in at upstash.com and create a **Redis** database (region: Frankfurt, eu-central-1).
2. Copy its **TLS** connection string. It starts with `rediss://` (two s). Production refuses plain `redis://`.

## 2. Database URLs for Render

Use the same Supabase session pooler as your local `.env`, with two changes:
- `connection_limit=5` instead of 15, so the shared pool still has room for everyone else;
- `sslmode=require&sslaccept=strict` on **both** URLs (production refuses anything weaker).

```
DATABASE_URL = postgresql://postgres.PROJECT_REF:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres?connection_limit=5&pool_timeout=20&sslmode=require&sslaccept=strict
DIRECT_URL   = postgresql://postgres.PROJECT_REF:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres?sslmode=require&sslaccept=strict
```

The database is already migrated. Render runs `prisma migrate deploy` on every start, which only
applies migrations that are new.

## 3. Email on Mailjet

1. Create a free account at mailjet.com.
2. In the account settings, under **Sender addresses**, add the address guests should see (your Gmail
   address works for a demo) and open the confirmation email Mailjet sends to it.
3. In the account settings, under **API keys**, copy the **API key** and the **secret key**. They are
   the login and password for sending mail. The secret key may be shown only once.

Mail sent from a Gmail address through another service can land in spam. Before a real launch, use an
address on your own domain and verify that domain in Mailjet.

## 4. Authenticator codes for admins (required in production)

In production, the admin console only opens for admins who have an authenticator app paired, and that
includes the super admins. Once per admin, on your own laptop:

1. In `Backend`, run `npm run mfa:setup` and enter the admin's website email.
2. Scan the QR with an authenticator app (Google Authenticator, Microsoft Authenticator) and type the
   six-digit code it shows.

The command saves everyone to `Backend/.env.mfa.json`, which Git ignores. Paste the whole file into
`MFA_SECRETS` in step 6, then delete it. The other admin has to scan their own QR, so do it together
in person. Never put these secrets in a chat, a screenshot or the repository. To add an admin later,
start from the value already on Render: save it as `.env.mfa.json`, run the command, and paste the
file back.

## 5. Stripe webhook

Stripe dashboard (**test mode**) → Developers → Webhooks → Add endpoint:
- URL: `https://hafletna-api.onrender.com/api/payments/stripe/webhook`;
- events: `payment_intent.succeeded` and `payment_intent.canceled`;
- copy its signing secret (`whsec_...`). The one in your local `.env` doesn't work for this endpoint.

## 6. The API on Render

1. Sign in at render.com with GitHub. Choose **New → Blueprint** and pick this repository. Render reads
   `render.yaml` and proposes one service, **hafletna-api**. Keep that name: the website and the
   scanner app point at `hafletna-api.onrender.com`. If Render says the name is taken, see
   "If the Render address is different" below.
2. Render asks for each secret. Paste:

| Setting | Value |
|---|---|
| `FRONTEND_URL` | `https://hafletna.vercel.app` for now. Step 8 sets the real address |
| `GOOGLE_CALLBACK_URL` | `https://hafletna.vercel.app/api/auth/google/callback` for now, as above |
| `DATABASE_URL`, `DIRECT_URL` | From step 2 |
| `REDIS_URL` | From step 1 (`rediss://...`) |
| `MAIL_FROM` | The sender address you confirmed in step 3 |
| `MAIL_USER`, `MAIL_PASS` | The Mailjet API key (`MAIL_USER`) and secret key (`MAIL_PASS`) from step 3 |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | As in your local `.env` |
| `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY` | Your Stripe **test** keys (`sk_test_...`, `pk_test_...`) |
| `STRIPE_WEBHOOK_SECRET` | From step 5 |
| `CLOUDINARY_*` | As in your local `.env` (poster uploads) |
| `SUPER_ADMIN_EMAILS` | The two super admin emails, comma separated, as in your local `.env` |
| `MFA_SECRETS` | The contents of `Backend/.env.mfa.json` from step 4 |

`JWT_SECRET` is generated by Render. The other settings come from `render.yaml`.

3. Deploy. When it is live, `https://hafletna-api.onrender.com/health` shows `{"status":"ok"}`.

## 7. The website on Vercel

1. Sign in at vercel.com with GitHub. Choose **Add New → Project**, import this repository and set
   **Root Directory** to `Frontend`. Vercel reads `Frontend/vercel.json`: no settings to add.
2. Deploy, then copy the address (e.g. `https://hafletna.vercel.app`).

## 8. Connect the two

1. **Render:** if the Vercel address isn't the one you entered, set `FRONTEND_URL` to it and
   `GOOGLE_CALLBACK_URL` to it plus `/api/auth/google/callback`. Save and redeploy.
2. **Google Cloud console → APIs & Services → Credentials → your OAuth client:**
   - add `https://<your-site>.vercel.app` to **Authorised JavaScript origins**;
   - add `https://<your-site>.vercel.app/api/auth/google/callback` to **Authorised redirect URIs**;
   - keep the localhost entries so local sign-in still works.

## 9. The scanner app

The app reads the API address at build time from `Scanner/.env`. Once the API is live, change it to:

```
EXPO_PUBLIC_API_URL=https://hafletna-api.onrender.com
```

Then restart Expo (`npx expo start --clear`) and scan the QR again. The phone no longer needs to be on
your Wi-Fi. After a quiet spell the first request waits for Render to wake. Offline scanning covers
the gate during that minute.

## Checklist after deploying

1. `https://<your-site>.vercel.app` loads the home page with Nasser.
2. Sign up with a new email and check the code arrives (look in spam too). Sign in with Google. Refresh: you stay signed in.
3. Choose tickets for Nasser and pay with Stripe's test card `4242 4242 4242 4242`. The order shows in My Tickets and the email arrives.
4. Open `/admin` as a super admin. It asks for the authenticator code, then shows the console.
5. Sign in on the scanner app and scan a ticket.

## If the Render address is different

If the service isn't called `hafletna-api`, replace `hafletna-api.onrender.com` in:
- `Frontend/vercel.json` (twice: the `/api` rewrite and `VITE_VOICE_URL`);
- `Scanner/.env`;
- the Stripe webhook URL.

Then push and redeploy the website.

## Notes

- **Security checks:** production mode turns on every check in `SECURITY-OPERATIONS.md`: HTTPS only,
  secure cookies, Stripe instead of the payment simulator, TLS to Redis and the database, and
  synthetic test accounts blocked from signing in.
- **Chatbot:** it is off (`ENABLE_AI=false`). Gemini's free tier may use what it receives to train
  Google's models, so turn it on only while the site holds test data, and add `GEMINI_API_KEY`.
- **Shared data:** the deployed site and your laptop share one database. A change in one shows in the other.
