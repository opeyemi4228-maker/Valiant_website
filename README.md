# The Valiant Movement website

Next.js 16 · Tailwind CSS 4 · Motion. Replaces the WordPress site at valiants.me.

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start
```

## Pages

| Route | Page |
|---|---|
| `/` | Home |
| `/about` · `/founder` · `/pledge` · `/ethics` · `/membership` | About the Movement |
| `/programmes` · `/programmes/choir` | Programmes, choir competition registration |
| `/events` · `/gallery` · `/contact` · `/donate` | |
| `/join` | Member registration (then: download the app and sign in with the same phone number) |
| `/download` | One link for flyers and QR codes: iPhone → App Store, Android → Google Play, others → `/app` |

Old WordPress addresses (`/join-us`, `/about-us`, `/meet-our-founder`, …) redirect to their new pages (see `next.config.mjs`).

## Editing content

- **Wording, links, phone numbers:** `lib/site.js`
- **Events:** `lib/events.js`. Add an entry; it moves from Upcoming to Past on its own.
- **Choir competition lists (LGAs, songs, declarations):** `lib/choir.js`
- **Photos:** `public/images/gallery/`, listed in `lib/site.js`.

## Registrations and messages

The Join, Choir and Contact forms post to `/api/join`, `/api/choir` and `/api/contact`. Each submission is validated on the server and stored in Neon Postgres, in the `members`, `choirs` and `messages` tables. Members get a reference such as `VM-LAG-000001`, choirs one such as `VYC-0001`.

Duplicate phone numbers and NINs are rejected by the database itself, members must be 18+, and a honeypot plus a per-IP rate limit keep bots out.

**Setting up:** put `DATABASE_URL` in `.env.local` (on Vercel, the Neon integration sets it), then run `npm run db:setup`. It creates the tables, is safe to run again, and imports any old `data/*.jsonl` records. Set `FORMS_WEBHOOK_URL` too if you want a second copy of every submission in a Google Sheet or CRM.

## Admin dashboard

`/admin` is for Movement staff. Everyone has their own account; there is no shared password.

| Role | Can |
| --- | --- |
| Super admin | Everything below, plus manage the team and read the activity log |
| Admin | All members, verification, messages, choir entries, CSV exports |
| State coordinator | Members in their own state only, and verify them |

- **First Super admin:** `npm run admin:create -- you@example.com "Your Name"`. It prints a temporary password, which must be changed at first sign-in. Run it again to recover a locked-out Super admin.
- **Everyone else:** Team → Add a team member. The temporary password is shown once, to share privately.
- **Forgotten password:** a Super admin resets it from the Team page.
- Members start as **Pending**. Coordinators call them, then mark them **Verified** or **Rejected** (with a reason).
- Sessions last 12 hours, can be signed out from Your account, and end at once when an admin is deactivated, has their role changed or their password reset. Sign-in is throttled per email and per address, and every sign-in, verification, export and team change is in the Activity log.

## Deploying to Vercel

1. Import the GitHub repo into Vercel.
2. Add the Neon integration (Storage → Neon). It sets `DATABASE_URL`.
3. Set `NIN_HASH_SECRET` (see `.env.example`). Without it, NIN registration is refused in production.
4. Run `npm run db:setup` once against the production database, then `npm run admin:create` for the first Super admin.

## Geography

The ward and polling-unit dropdowns use INEC's register (37 states, 774 LGAs, 8,809 wards, 176,623 polling units) in `public/geo/`, fetched one state and one LGA at a time. The data comes from the MAAP project's `scripts/build-geography.mjs`; copy `public/geo` across again if INEC publishes a revision.

## Production checks and rollout

Use Node 24, then run `npm ci`, `npm test`, `npm run build`, and `npm run check:production` with deployment configuration available. Tests use an isolated PostgreSQL-compatible database and simulated external services. See [the production rollout guide](docs/PRODUCTION.md) for required secrets, mobile-client contract changes, payout reconciliation, provider acceptance tests, and rollback. Live withdrawals stay disabled unless `MONNIFY_PAYOUTS_ENABLED=true` is explicitly configured.
