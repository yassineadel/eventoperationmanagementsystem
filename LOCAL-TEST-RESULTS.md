# Hafletna local verification on 16 December 2026

The homepage, health endpoint and public event catalogue returned HTTP 200 during local verification. Redis connected. No customer bookings or payments were used. The integration checks below were separate from the automated tests and preceded the final cleanup. See the [security report](SECURITY-REVIEW.md) for scope and remaining work.

## Automated checks

| Check | Result |
| --- | --- |
| Frontend tests | 231 passed |
| Backend security and service checks | 29 passed, including the new refund regression |
| Backend public cache | 6 passed |
| Performance runner and grading | 16 passed |
| Prisma helper tests | 4 passed |
| Layout validation | All 9 passed |
| Backend build, frontend build and frontend lint | Passed |

## Integration checks

| Area | Evidence |
| --- | --- |
| Booking | In a temporary database, a synthetic customer signed in, held tickets, checked cart totals and submitted checkout twice. Both submissions returned the same order and payment. A simulated decline released the reservation. Standing and reserved seating both passed. |
| Stripe | The real Stripe sandbox confirmed a test Visa payment for EGP 110. Order polling detected payment, the order became PAID and the wallet contained exactly one ticket with a QR code. No real money moved. |
| Refund | A single-connection test initially timed out. The eligibility query now runs inside the transaction holding the ticket lock. After the change the customer request, admin approval and settlement succeeded. Stripe confirmed the EGP 100 ticket refund. The EGP 10 test service fee was reversed separately. All test payments were fully reversed. |
| Transfer and gate | The recipient received a new QR token. The gate service rejected the old token, accepted the new one once and rejected a repeat scan. |
| Text and voice | The live assistant answered a booking question. The Gemini embedding call returned 768 dimensions. A synthetic Windows voice asked a question through the application WebSocket. The service returned the correct transcript and 518,400 bytes of response audio. |
| Cloudinary | Authenticated successfully, stored an 8 by 8 pixel synthetic image via the poster service as WebP and confirmed deletion of that test asset. |
| Other services | Gmail SMTP authenticated without sending mail. Google sign-in redirected to Google and set a browser state cookie. |

## What remains unverified

- No enabled Stripe test endpoint matched the payment webhook route, and no local Stripe CLI listener was observed. Order polling worked. Check webhook delivery before deployment.
- The booking checks used the compiled Express API with disposable PostgreSQL-compatible PGlite data, stubbed Redis and mail, and no Google sign-in. The hosted catalogue and availability were checked separately. Multi-user concurrency and the full native PostgreSQL integration suite remain unverified.
- These checks did not exercise a browser card form, real microphone or speaker, physical scanner, full OAuth callback or inbox delivery. Live chat tests can contribute to aggregate visitor analytics. Stripe retains test records.
- The security tests cover selected defensive controls. They do not certify production security. Rotate the previously shared secrets before deployment.
