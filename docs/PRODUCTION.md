# Production rollout

## Current validation

The production candidate builds successfully with Next.js Turbopack. `npm test` runs isolated PostgreSQL-compatible regression tests using PGlite and the actual application schema and SQL. External payment responses are simulated. These tests do not establish Neon multi-connection concurrency behavior, provider approval, SMS delivery, mobile-client compatibility, or live payment settlement.

The local environment checked on 19 November 2026 lacks `NIN_HASH_SECRET`, `MEMBER_AUTH_SECRET`, and an SMS key (then Termii, now KudiSMS). No live database migrations, payments, SMS messages, deployments, or secrets changes were performed.

## Install and verify

Use Node 24 LTS (minimum 22.15 for the test loader).

```sh
npm ci
npm test
npm audit --omit=dev --audit-level=high
npm run build
npm run check:production
```

The build downloads Google Fonts. Allow access to Google Fonts in the build environment. CI runs tests, the production dependency audit, and the build on pushes and pull requests. Supply configuration to `check:production` in the deployment environment; it prints missing variable names, never their values.

## Required configuration

- `DATABASE_URL`: the intended Neon environment, with backups and recovery configured. Run `npm run db:setup` against a staging database first, then against the production database during the approved rollout. Do not import historical data twice without reviewing it.
- `NIN_HASH_SECRET`: a stable high-entropy value. Recover the original secret if NIN fingerprints already exist; replacing it breaks duplicate detection. Never substitute a new random value for an established production secret.
- `PREMBLY_SECRET_KEY`: the live secret key, to confirm NINs with NIMC (`lib/prembly.js`). Sandbox keys are ignored on Vercel production. Keep the Prembly wallet funded: when it is empty members still join, unconfirmed, and the log says `code 03`. `PREMBLY_DAILY_LIMIT` (default 1000) caps paid checks in any 24 hours. Enable the full **National Identity Number (NIN)** product, not NIN Basic: the linked phone number comes only with the full record. A live match approves the membership at once (`ninApproves` in `lib/submissions.js`); sandbox matches approve nobody. Before wide launch set `PHONE_CODES=on`, so an approved member has proved they hold the phone.
- `MEMBER_AUTH_SECRET`: a separate high-entropy value for OTP HMACs. Generate secrets in a trusted secret manager and keep them out of git. Rotation invalidates outstanding OTPs.
- `KUDISMS_API_KEY` and an approved Corporate Sender ID in `KUDISMS_SENDER_ID` (plus, ideally, an approved OTP app name and template in `KUDISMS_APP_NAME_CODE` and `KUDISMS_TEMPLATE_CODE`): verify real SMS delivery to a DND line, then set `PHONE_CODES=on`. Keep the KudiSMS balance funded: error 109 means codes stopped going out.
- `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`: required together when enabling calls. Register and verify the LiveKit webhook.
- `MONNIFY_API_KEY`, `MONNIFY_SECRET_KEY`, `MONNIFY_CONTRACT_CODE`: required together for payments. Use the matching sandbox URL in staging and `https://api.monnify.com` in production.
- `MONNIFY_DISBURSEMENT_ACCOUNT`: required for payouts. `MONNIFY_PAYOUTS_ENABLED` defaults off and must explicitly equal `true` to expose withdrawals. Enable only after the checks below pass.
- Remove fixed `REVIEW_PHONE` / `REVIEW_CODE` credentials before a general launch. Never give review accounts withdrawable real funds.

## Mobile API contract changes: deploy clients first

`GET /api/mobile/v1/config` advertises `paymentIdempotencyRequired` and `authenticatedMediaRequired`.

1. Withdrawal and cause-gift POST requests require an `Idempotency-Key` header containing 16 to 128 letters, digits, underscores or hyphens (a UUID is suitable). Generate one per deliberate user payment, persist it across reconnects, and reuse it on every retry. A different payload with the same key returns 409. Do not generate a fresh key merely because a response was lost. Whole-naira amounts are required.
2. Post, story and chat attachment requests require the same `Authorization: Bearer …` header as API calls. Configure image/audio fetchers, including range requests, to send the header to this origin only. Do not put session tokens in URLs. Media now uses `private, no-store`; clear legacy cached private media on sign-out in the mobile client.
3. Chat polling with `after` returns the oldest unseen page first, `more` and `nextAfter`. Drain pages while `more` is true before resuming polling. Initial history still returns the newest page in chronological order. The send-message response now fetches its exact inserted message.
4. Raise `MIN_APP_VERSION` to the first compatible mobile release before enforcing the new contract for deployed clients. The mobile client source is not in this repository, so client changes and device testing remain required.

## Payment reconciliation

Withdrawals are initiated with Monnify v2 and the verified destination account name. Unknown transport/response errors leave the ledger pending. They never automatically refund or create a second transfer. Ordinary failure can refund a pending withdrawal; a reversal can refund a pending or successful withdrawal exactly once. Signed duplicate or late success notifications cannot debit it again.

`POST /api/mobile/v1/wallet/withdraw/verify` accepts `{ "reference": "wd_…" }` with the member bearer token. It queries the provider, verifies reference, amount, currency and bank destination, then settles the existing ledger operation. It never initiates a payout. Configure the mobile client to call this for pending withdrawals; the wallet ledger also exposes pending records.

`GET /api/cron/payments` runs every 30 minutes (`vercel.json`, needs `CRON_SECRET`) as the safety net for missed webhooks. For each deposit or withdrawal still pending after ten minutes it asks Monnify and settles the result. It only queries: it never initiates or repeats a payout. A checkout still unpaid after 24 hours is closed as `ABANDONED`; if that money arrives later, the webhook still credits it once. `POST /api/mobile/v1/wallet/deposit/verify` uses the same check and is rate-limited per member.

Monitor pending withdrawals older than your settlement SLA (for example, ten minutes), using a restricted operational database view:

```sql
select reference, member_id, amount_kobo, created_at
from wallet_ledger
where kind = 'withdrawal' and status = 'pending'
  and created_at < now() - interval '10 minutes'
order by created_at;
```

If a process dies after the hold and before the provider request, the hold also remains pending. Operators must reconcile against the provider dashboard/support records; a timeout or transient “not found” alone is not sufficient proof to refund or resubmit. Establish an alert and an owner for these exceptions before enabling live payouts. Do not manually edit wallet balances without an audited settlement procedure.

## Provider acceptance checks

In staging, exercise a successful checkout; repeated signed deposit callbacks; a failed withdrawal; a delayed/uncertain withdrawal; success followed by reversal; duplicate and out-of-order webhooks; lost client responses; and simultaneous same-key requests over separate Neon connections. Check that ledger totals and balances agree and that each intended transfer reaches the bank at most once. Test repeated cause gifts too.

Monnify's current documentation requires live disbursement enablement, approved static egress IP addresses, and handling of pending authorization. Confirm the deployment's outbound IP arrangement and provider account settings. This repository does not change MFA or provider security settings. Configure signed payment webhooks at `/api/payments/monnify/webhook`; unsigned notifications are rejected even in sandbox, so use server-side verification or a properly signed test fixture where sandbox signatures are unavailable.

References: [Monnify single transfers](https://developers.monnify.com/docs/disbursements/single-transfers), [destination account name requirement](https://developers.monnify.com/blog/changes-to-monnify-disbursement), [webhook events](https://developers.monnify.com/docs/webhooks/event-types).

## Release and rollback

Take a database backup, create the initial super admin with `npm run admin:create`, replace its temporary password, and verify role/state restrictions with test accounts. Smoke-test public registration, geography dropdowns, contact/choir submissions, admin sign-in, OTP, private media, messages and calls. Use synthetic data in a separate staging database.

Deploy code and compatible mobile clients together. Keep payouts disabled until the acceptance checks and monitoring are complete. To contain a payment incident, set `MONNIFY_PAYOUTS_ENABLED=false` and redeploy; keep the webhook and verification routes running so existing withdrawals can settle. Do not roll back to the unsafe payout implementation or reuse old mobile payment behavior.

## Added 21 November 2026: the rest of the member app

New tables (applied with `npm run db:setup`, which now never moves the member-number counter backwards):
`member_images`, `email_tokens`, `post_reposts`, `member_reports`, `member_devices`, `dues_attempts`, and columns on
`members` (`email`, `email_verified_at`, `username`, `photo_id`, `cover_id`, `invite_code`), `chat_media`
(`name`, `size`) and `chat_members` (`delivered_at`).

- **Automatic dues:** `vercel.json` schedules `/api/cron/dues` every 15 minutes on the 28th and every two hours on
  the 29th. Set `CRON_SECRET`. Each run charges a batch; `dues_attempts` makes every member's outcome happen once.
  Frequent schedules (these and `/api/cron/payments` every 30 minutes) need a Vercel Pro plan; on Hobby, change
  each to a single daily run.
- **Moderation:** `/admin/moderation` lists reported and flagged posts and reports about members. Coordinators see
  their own state. Every action is in the activity log.
- **Pushes and live chat:** `ABLY_API_KEY` turns on live chat; Expo pushes need no key (optionally
  `EXPO_ACCESS_TOKEN`). Message pushes respect muted chats; a phone's token moves to whoever signed in last on it
  and is forgotten when the member signs out everywhere.
- **Email sign-up:** `RESEND_API_KEY` and a verified sending domain. Links last three days and work once.
- **App links:** `APPLE_TEAM_ID` and `ANDROID_CERT_SHA256`.
- **Chat files:** 3 MB each, served only as downloads (`Content-Disposition: attachment`, `nosniff`).
- **Direct chats** are open between any two members (was: same LGA). The safeguards are a cap of 20 new chats an
  hour and 60 a day, blocking, member reports, and calls that open only after three messages each way.

## Added 30 November 2026: member account numbers

Members open their own account number with their NIN alone, never a BVN (`POST /api/mobile/v1/wallet/account`). The number is sent to
Monnify and never stored; `reserved_accounts` keeps only when the member agreed. Monnify
may cap NIN-only accounts lower than accounts with both IDs: confirm the limits with Monnify before launch.

1. Run `npm run db:setup` **before** deploying this code. It adds columns to `reserved_accounts` and keys accounts by
   member and Monnify contract, so sandbox and live numbers never mix.
2. In Vercel, set sandbox values for Preview only and live values for Production only. On the live site
   (`VERCEL_ENV=production`) sandbox keys or the sandbox address switch payments off and reject webhooks.
3. Release the app version with the "Activate my account" screen at the same time: account numbers are no longer
   opened automatically.
4. `/api/cron/payments` also checks 25 accounts a run, longest unchecked first, for transfers whose webhook never came.
   Opening the wallet checks that member's own account. Raise the batch as membership grows.
5. Before launch, use Monnify's sandbox simulator in a browser to send a transfer to a test account. Confirm that the
   webhook credits it, then that the check credits nothing more. Also block the webhook once and confirm recovery.

Transfers to an account with no member: `select * from wallet_ledger where detail->>'reason' = 'UNMATCHED_ACCOUNT'`.
Accounts to close by hand: `select * from audit_log where detail ? 'closeMonnifyAccount'`.
