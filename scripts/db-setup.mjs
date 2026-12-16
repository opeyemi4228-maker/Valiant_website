/**
 * Creates the tables (safe to run again) and imports any records still in
 * data/*.jsonl from before the move to Postgres. Run with:
 *   npm run db:setup
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Put it in .env.local.");
  process.exit(1);
}
const sql = neon(url);

/*
 * Each table keeps the columns we look things up by, and the rest of the
 * submission as JSON, so a new form field never needs a migration.
 */
await sql.transaction([
  // Setup may build indexes on big tables: the database's usual 30-second limit doesn't apply here.
  sql`set local statement_timeout = 0`,
  sql`create table if not exists members (
    id          bigserial primary key,
    reference   text unique,
    received_at timestamptz not null default now(),
    phone       text not null,
    nin_hash    text,
    data        jsonb not null default '{}'
  )`,
  sql`create unique index if not exists members_phone_key on members (phone)`,
  sql`create unique index if not exists members_nin_hash_key on members (nin_hash) where nin_hash is not null`,
  sql`create index if not exists members_received_at_idx on members (received_at desc)`,
  sql`create index if not exists members_state_idx on members ((data->>'state'))`,

  sql`create table if not exists choirs (
    id          bigserial primary key,
    reference   text unique,
    received_at timestamptz not null default now(),
    data        jsonb not null default '{}'
  )`,
  sql`create index if not exists choirs_received_at_idx on choirs (received_at desc)`,

  sql`create table if not exists messages (
    id          bigserial primary key,
    reference   text unique,
    received_at timestamptz not null default now(),
    data        jsonb not null default '{}'
  )`,
  sql`create index if not exists messages_received_at_idx on messages (received_at desc)`,

  /* Verification: every member starts pending until a coordinator checks them. */
  sql`alter table members add column if not exists status text not null default 'pending'`,
  sql`alter table members add column if not exists status_note text`,
  sql`alter table members add column if not exists reviewed_by bigint`,
  sql`alter table members add column if not exists reviewed_at timestamptz`,
  sql`create index if not exists members_status_idx on members (status)`,
  sql`alter table messages add column if not exists handled_at timestamptz`,
  sql`alter table messages add column if not exists handled_by bigint`,

  /* The admin team. Roles: super_admin, admin, coordinator (one state). */
  sql`create table if not exists admins (
    id                    bigserial primary key,
    email                 text not null unique,
    name                  text not null,
    role                  text not null check (role in ('super_admin', 'admin', 'coordinator')),
    state                 text,
    password_hash         text not null,
    must_change_password  boolean not null default true,
    active                boolean not null default true,
    created_at            timestamptz not null default now(),
    last_login_at         timestamptz
  )`,
  sql`create table if not exists admin_sessions (
    token_hash    text primary key,
    admin_id      bigint not null references admins (id) on delete cascade,
    created_at    timestamptz not null default now(),
    expires_at    timestamptz not null,
    last_seen_at  timestamptz not null default now(),
    user_agent    text,
    ip            text
  )`,
  sql`create index if not exists admin_sessions_admin_idx on admin_sessions (admin_id)`,

  /* Sign-in attempts and form posts, counted per key for throttling. */
  sql`create table if not exists rate_hits (
    key  text not null,
    at   timestamptz not null default now()
  )`,
  sql`create index if not exists rate_hits_key_at_idx on rate_hits (key, at desc)`,

  /* Who did what, for accountability. */
  sql`create table if not exists audit_log (
    id        bigserial primary key,
    at        timestamptz not null default now(),
    admin_id  bigint references admins (id) on delete set null,
    action    text not null,
    target    text,
    detail    jsonb not null default '{}'
  )`,
  sql`create index if not exists audit_log_at_idx on audit_log (at desc)`,

  /*
   * The Valiant mobile app. Members registered on the website or in the app
   * are the same rows in `members`; the app signs them in with a one-time
   * code sent to that phone number (and, once they set one, a password).
   */
  sql`alter table members add column if not exists phone_verified_at timestamptz`,
  sql`alter table members add column if not exists password_hash text`,
  sql`alter table members add column if not exists last_seen_at timestamptz`,
  sql`create index if not exists members_lga_idx on members ((data->>'state'), (data->>'lga'))`,
  sql`create index if not exists members_ward_code_idx on members ((data->>'wardCode'))`,
  sql`create index if not exists members_pu_code_idx on members ((data->>'pollingUnitCode'))`,
  sql`create index if not exists members_referred_by_idx on members ((data->>'referredBy')) where data ? 'referredBy'`,

  sql`create table if not exists member_sessions (
    token_hash    text primary key,
    member_id     bigint not null references members (id) on delete cascade,
    created_at    timestamptz not null default now(),
    expires_at    timestamptz not null,
    last_seen_at  timestamptz not null default now(),
    platform      text,
    device        text,
    ip            text
  )`,
  sql`create index if not exists member_sessions_member_idx on member_sessions (member_id)`,

  /* One-time codes. Only an HMAC of the code is kept, never the code itself. */
  sql`create table if not exists otp_challenges (
    id           uuid primary key default gen_random_uuid(),
    purpose      text not null check (purpose in ('register', 'signin')),
    phone        text not null,
    code_hash    text not null,
    payload      jsonb,
    member_id    bigint references members (id) on delete cascade,
    attempts     int not null default 0,
    resends      int not null default 0,
    created_at   timestamptz not null default now(),
    sent_at      timestamptz not null default now(),
    expires_at   timestamptz not null,
    consumed_at  timestamptz
  )`,
  sql`create index if not exists otp_challenges_phone_idx on otp_challenges (phone, created_at desc)`,

  /*
   * The member feed (app phase 1). A post is written to one audience: the
   * author's ward, LGA, state or the whole nation. `scope_key` is what the
   * audience is matched on: the ward code, "state|lga", the state, or ''.
   */
  sql`create table if not exists posts (
    id             bigserial primary key,
    author_id      bigint not null references members (id) on delete cascade,
    scope          text not null check (scope in ('ward', 'lga', 'state', 'nation')),
    scope_key      text not null default '',
    body           text not null default '',
    like_count     int not null default 0,
    comment_count  int not null default 0,
    pinned_at      timestamptz,
    hidden_at      timestamptz,
    flagged_at     timestamptz,
    flag_reasons   text[],
    created_at     timestamptz not null default now()
  )`,
  sql`create index if not exists posts_scope_idx on posts (scope, scope_key, created_at desc, id desc) where hidden_at is null`,
  sql`create index if not exists posts_author_idx on posts (author_id, created_at desc)`,
  /* Photos, compressed on the phone to about 200 KB, kept as base64 and served by id. */
  sql`create table if not exists post_media (
    id          uuid primary key default gen_random_uuid(),
    post_id     bigint not null references posts (id) on delete cascade,
    position    int not null default 0,
    mime        text not null,
    width       int,
    height      int,
    data        text not null,
    created_at  timestamptz not null default now()
  )`,
  sql`create index if not exists post_media_post_idx on post_media (post_id, position)`,
  sql`create table if not exists post_likes (
    post_id     bigint not null references posts (id) on delete cascade,
    member_id   bigint not null references members (id) on delete cascade,
    created_at  timestamptz not null default now(),
    primary key (post_id, member_id)
  )`,
  sql`create table if not exists post_comments (
    id          bigserial primary key,
    post_id     bigint not null references posts (id) on delete cascade,
    author_id   bigint not null references members (id) on delete cascade,
    body        text not null,
    hidden_at   timestamptz,
    created_at  timestamptz not null default now()
  )`,
  sql`create index if not exists post_comments_post_idx on post_comments (post_id, created_at)`,
  sql`create table if not exists post_reports (
    post_id     bigint not null references posts (id) on delete cascade,
    member_id   bigint not null references members (id) on delete cascade,
    reason      text,
    created_at  timestamptz not null default now(),
    primary key (post_id, member_id)
  )`,
  /* What the bell shows: likes, comments, referrals, dues and system notes. */
  sql`create table if not exists notifications (
    id          bigserial primary key,
    member_id   bigint not null references members (id) on delete cascade,
    type        text not null,
    actor_id    bigint references members (id) on delete set null,
    body        text not null,
    target      text,
    read_at     timestamptz,
    created_at  timestamptz not null default now()
  )`,
  sql`create index if not exists notifications_member_idx on notifications (member_id, created_at desc)`,

  /*
   * Chats (app phase 2). Community threads belong to a place (polling unit,
   * ward, LGA or state) and everyone placed there can read them; membership
   * follows the member's address. Direct threads have exactly two members.
   * Named chat_* because `messages` already holds contact-form messages.
   */
  sql`create table if not exists chat_threads (
    id               bigserial primary key,
    kind             text not null check (kind in ('community', 'direct')),
    level            text check (level in ('pu', 'ward', 'lga', 'state')),
    place_key        text,
    pair_key         text unique,
    last_message_at  timestamptz,
    created_at       timestamptz not null default now(),
    unique (level, place_key)
  )`,
  sql`create table if not exists chat_members (
    thread_id     bigint not null references chat_threads (id) on delete cascade,
    member_id     bigint not null references members (id) on delete cascade,
    last_read_at  timestamptz,
    muted         boolean not null default false,
    primary key (thread_id, member_id)
  )`,
  sql`create index if not exists chat_members_member_idx on chat_members (member_id)`,
  sql`create table if not exists chat_messages (
    id           bigserial primary key,
    thread_id    bigint not null references chat_threads (id) on delete cascade,
    sender_id    bigint references members (id) on delete set null,
    body         text not null default '',
    flagged      text[],
    deleted_at   timestamptz,
    created_at   timestamptz not null default now()
  )`,
  sql`create index if not exists chat_messages_thread_idx on chat_messages (thread_id, id desc)`,
  sql`create table if not exists chat_media (
    id          uuid primary key default gen_random_uuid(),
    message_id  bigint not null references chat_messages (id) on delete cascade,
    position    int not null default 0,
    mime        text not null,
    width       int,
    height      int,
    data        text not null
  )`,
  sql`create index if not exists chat_media_message_idx on chat_media (message_id, position)`,
  sql`create table if not exists chat_blocks (
    member_id   bigint not null references members (id) on delete cascade,
    blocked_id  bigint not null references members (id) on delete cascade,
    created_at  timestamptz not null default now(),
    primary key (member_id, blocked_id)
  )`,

  /*
   * Chat extras: replies, reactions, voice notes and call records. A call
   * record in a chat is a message whose meta.call says what happened.
   * updated_at moves whenever a message changes (deleted, reacted to), so
   * an open chat can pick up those changes when it polls.
   */
  sql`alter table chat_messages add column if not exists reply_to bigint references chat_messages (id) on delete set null`,
  sql`alter table chat_messages add column if not exists meta jsonb`,
  sql`alter table chat_messages add column if not exists updated_at timestamptz not null default now()`,
  sql`create index if not exists chat_messages_updated_idx on chat_messages (thread_id, updated_at)`,
  sql`alter table chat_media add column if not exists duration_ms int`,
  sql`alter table chat_media add column if not exists wave smallint[]`,
  /* Documents sent in a chat keep their file name and size. */
  sql`alter table chat_media add column if not exists name text`,
  /* When this member's phone last fetched the chat: the sender's second tick. */
  sql`alter table chat_members add column if not exists delivered_at timestamptz`,
  sql`alter table chat_media add column if not exists size int`,
  sql`create table if not exists chat_reactions (
    message_id  bigint not null references chat_messages (id) on delete cascade,
    member_id   bigint not null references members (id) on delete cascade,
    emoji       text not null,
    created_at  timestamptz not null default now(),
    primary key (message_id, member_id)
  )`,

  /*
   * Calls. A direct call rings the other member; a huddle is a live voice or
   * video room in a community chat that anyone placed there can join. The
   * media itself goes through LiveKit; this only records who called whom
   * and what happened. One live call per chat at a time.
   */
  sql`create table if not exists calls (
    id            uuid primary key default gen_random_uuid(),
    thread_id     bigint not null references chat_threads (id) on delete cascade,
    kind          text not null check (kind in ('direct', 'huddle')),
    video         boolean not null default false,
    started_by    bigint references members (id) on delete set null,
    status        text not null check (status in ('ringing', 'live', 'ended', 'missed', 'declined', 'cancelled')),
    created_at    timestamptz not null default now(),
    answered_at   timestamptz,
    ended_at      timestamptz
  )`,
  sql`create unique index if not exists calls_one_live_per_thread on calls (thread_id) where status in ('ringing', 'live')`,
  sql`create index if not exists calls_ringing_idx on calls (status, created_at) where status = 'ringing'`,

  /*
   * Wallet and dues (app phase 3). Money is kept in kobo, as whole numbers.
   * Every movement is a ledger row with our own unique reference, so a
   * webhook delivered twice can never credit twice. Balances only change in
   * the same statement that writes the ledger row.
   */
  sql`create table if not exists wallets (
    member_id     bigint primary key references members (id) on delete cascade,
    balance_kobo  bigint not null default 0 check (balance_kobo >= 0),
    updated_at    timestamptz not null default now()
  )`,
  sql`create table if not exists wallet_ledger (
    id            bigserial primary key,
    member_id     bigint references members (id) on delete set null,
    kind          text not null check (kind in ('deposit', 'withdrawal', 'dues', 'reward', 'reversal', 'gift')),
    amount_kobo   bigint not null,
    status        text not null default 'pending' check (status in ('pending', 'success', 'failed')),
    reference     text not null unique,
    provider_ref  text,
    detail        jsonb not null default '{}',
    created_at    timestamptz not null default now(),
    settled_at    timestamptz
  )`,
  sql`create index if not exists wallet_ledger_member_idx on wallet_ledger (member_id, created_at desc)`,
  sql`create table if not exists reserved_accounts (
    member_id          bigint primary key references members (id) on delete cascade,
    account_reference  text not null unique,
    accounts           jsonb not null default '[]',
    created_at         timestamptz not null default now()
  )`,
  /* One account per member per Monnify contract, so sandbox and live numbers never mix. The BVN or NIN itself is never kept. */
  sql`alter table reserved_accounts add column if not exists contract_code text not null default ''`,
  sql`alter table reserved_accounts add column if not exists kyc_bvn boolean not null default false`,
  sql`alter table reserved_accounts add column if not exists kyc_nin boolean not null default false`,
  sql`alter table reserved_accounts add column if not exists consented_at timestamptz`,
  sql`alter table reserved_accounts add column if not exists checked_at timestamptz`,
  sql`alter table reserved_accounts drop constraint if exists reserved_accounts_pkey`,
  sql`alter table reserved_accounts drop constraint if exists reserved_accounts_account_reference_key`,
  sql`create unique index if not exists reserved_accounts_member_contract_key on reserved_accounts (member_id, contract_code)`,
  sql`create unique index if not exists reserved_accounts_contract_ref_key on reserved_accounts (contract_code, account_reference)`,
  sql`create index if not exists reserved_accounts_check_idx on reserved_accounts (contract_code, checked_at nulls first)`,
  sql`create table if not exists payout_accounts (
    id              bigserial primary key,
    member_id       bigint not null references members (id) on delete cascade,
    bank_code       text not null,
    bank_name       text not null,
    account_number  text not null,
    account_name    text not null,
    created_at      timestamptz not null default now(),
    unique (member_id, bank_code, account_number)
  )`,
  /* One dues charge per member per month, with the 50/20/20/10 split as recorded at the time. */
  sql`create table if not exists dues_charges (
    id           bigserial primary key,
    member_id    bigint references members (id) on delete set null,
    period       text not null,
    amount_kobo  bigint not null,
    shares       jsonb not null,
    ward_code    text,
    lga_key      text,
    state        text,
    ledger_ref   text not null unique,
    created_at   timestamptz not null default now(),
    unique (member_id, period)
  )`,
  sql`create table if not exists treasuries (
    level         text not null check (level in ('ward', 'lga', 'state', 'national')),
    place_key     text not null,
    balance_kobo  bigint not null default 0,
    updated_at    timestamptz not null default now(),
    primary key (level, place_key)
  )`,

  /* Saved posts: a member's private bookmarks. */
  sql`create table if not exists post_saves (
    post_id     bigint not null references posts (id) on delete cascade,
    member_id   bigint not null references members (id) on delete cascade,
    created_at  timestamptz not null default now(),
    primary key (member_id, post_id)
  )`,

  /*
   * Stories: a photo and a line, seen by Valiants in the author's LGA for
   * 24 hours. Old ones are swept away by the stories route.
   */
  sql`create table if not exists stories (
    id          bigserial primary key,
    author_id   bigint not null references members (id) on delete cascade,
    lga_key     text not null,
    caption     text not null default '',
    mime        text not null,
    width       int,
    height      int,
    data        text not null,
    media_id    uuid not null default gen_random_uuid() unique,
    created_at  timestamptz not null default now()
  )`,
  sql`create index if not exists stories_lga_idx on stories (lga_key, created_at desc)`,
  sql`create table if not exists story_views (
    story_id    bigint not null references stories (id) on delete cascade,
    member_id   bigint not null references members (id) on delete cascade,
    created_at  timestamptz not null default now(),
    primary key (story_id, member_id)
  )`,

  /*
   * Causes members can back from their wallet. Coordinators create them;
   * a cause can be for the whole nation or one state, LGA or ward. Totals
   * are kept on the row, written in the same statement as each gift.
   */
  sql`create table if not exists causes (
    id           bigserial primary key,
    title        text not null,
    summary      text not null default '',
    level        text not null default 'national' check (level in ('national', 'state', 'lga', 'ward')),
    place_key    text not null default 'NG',
    goal_kobo    bigint not null check (goal_kobo > 0),
    raised_kobo  bigint not null default 0,
    donors       int not null default 0,
    active       boolean not null default true,
    ends_at      timestamptz,
    created_by   bigint references admins (id) on delete set null,
    created_at   timestamptz not null default now()
  )`,
  sql`create table if not exists cause_gifts (
    id           bigserial primary key,
    cause_id     bigint not null references causes (id) on delete cascade,
    member_id    bigint references members (id) on delete set null,
    amount_kobo  bigint not null check (amount_kobo > 0),
    ledger_ref   text not null unique,
    created_at   timestamptz not null default now()
  )`,
  sql`create index if not exists cause_gifts_cause_idx on cause_gifts (cause_id, member_id)`,

  /*
   * Profiles (member spec §1 and §12): an email to sign in with, a unique
   * @username, a profile photo and a cover, and a short invite code.
   */
  sql`alter table members add column if not exists email text`,
  sql`alter table members add column if not exists email_verified_at timestamptz`,
  sql`alter table members add column if not exists username text`,
  sql`alter table members add column if not exists photo_id uuid`,
  sql`alter table members add column if not exists cover_id uuid`,
  sql`alter table members add column if not exists invite_code text`,
  sql`create unique index if not exists members_email_key on members (lower(email)) where email is not null`,
  sql`create unique index if not exists members_username_key on members (username) where username is not null`,
  sql`create unique index if not exists members_invite_code_key on members (invite_code) where invite_code is not null`,
  /* Profile photos and covers, compressed on the phone, kept as base64 and served by id. */
  sql`create table if not exists member_images (
    id          uuid primary key default gen_random_uuid(),
    member_id   bigint not null references members (id) on delete cascade,
    kind        text not null check (kind in ('photo', 'cover')),
    mime        text not null,
    data        text not null,
    created_at  timestamptz not null default now()
  )`,
  sql`create index if not exists member_images_member_idx on member_images (member_id, kind)`,
  /* Email confirmation links. Only the token's SHA-256 is kept. */
  sql`create table if not exists email_tokens (
    token_hash  text primary key,
    member_id   bigint not null references members (id) on delete cascade,
    email       text not null,
    expires_at  timestamptz not null,
    used_at     timestamptz,
    created_at  timestamptz not null default now()
  )`,

  /* Reposts: sharing a post you can read with your own followers' feeds. */
  sql`alter table posts add column if not exists repost_count int not null default 0`,
  sql`create table if not exists post_reposts (
    post_id     bigint not null references posts (id) on delete cascade,
    member_id   bigint not null references members (id) on delete cascade,
    created_at  timestamptz not null default now(),
    primary key (post_id, member_id)
  )`,
  sql`create index if not exists post_reposts_member_idx on post_reposts (member_id, created_at desc)`,

  /* Reports about a member (not a post), queued for coordinators. The reported member is never told. */
  sql`create table if not exists member_reports (
    id           bigserial primary key,
    reporter_id  bigint references members (id) on delete set null,
    reported_id  bigint not null references members (id) on delete cascade,
    reason       text not null check (reason in ('harassment', 'spam', 'impersonation', 'hate', 'violence', 'other')),
    details      text not null default '',
    thread_id    bigint,
    status       text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
    created_at   timestamptz not null default now(),
    reviewed_at  timestamptz,
    reviewed_by  bigint references admins (id) on delete set null
  )`,
  sql`create unique index if not exists member_reports_one_open on member_reports (reporter_id, reported_id) where status = 'open'`,
  sql`create index if not exists member_reports_status_idx on member_reports (status, created_at desc)`,

  /* Phones that receive push notifications: an Expo token for messages, a VoIP token for ringing calls. */
  sql`create table if not exists member_devices (
    member_id   bigint not null references members (id) on delete cascade,
    device      text not null,
    platform    text not null,
    expo_token  text,
    voip_token  text,
    voip_type   text,
    updated_at  timestamptz not null default now(),
    primary key (member_id, device)
  )`,
  sql`create index if not exists member_devices_expo_idx on member_devices (expo_token) where expo_token is not null`,

  /* Automatic dues on the 28th: one attempt record per member per month, so a failure is told once. */
  sql`create table if not exists dues_attempts (
    member_id   bigint not null references members (id) on delete cascade,
    period      text not null,
    outcome     text not null check (outcome in ('paid', 'short', 'free', 'already')),
    created_at  timestamptz not null default now(),
    primary key (member_id, period)
  )`,

  /*
   * Leadership. Each leader is a member appointed to one seat: Super Admin and
   * National (the whole nation), State, LGA, Ward or Polling Unit seats
   * (roles: below). `place_key` is 'NG',
   * the state, "state|lga" or the ward code. An appointment that ends keeps
   * its row (ended_at), so the history of who led where is never lost.
   */
  sql`create table if not exists leaders (
    id                   bigserial primary key,
    member_id            bigint not null references members (id) on delete cascade,
    level                text not null check (level in ('super', 'national', 'state', 'lga', 'ward')),
    state                text,
    lga                  text,
    ward                 text,
    ward_code            text,
    place_key            text not null,
    appointed_by         bigint references members (id) on delete set null,
    appointed_by_admin   bigint references admins (id) on delete set null,
    appointed_at         timestamptz not null default now(),
    ended_at             timestamptz,
    ended_by             bigint references members (id) on delete set null,
    end_reason           text
  )`,
  sql`create unique index if not exists leaders_one_seat_per_member on leaders (member_id) where ended_at is null`,
  sql`create unique index if not exists leaders_one_per_seat on leaders (level, place_key) where ended_at is null and level in ('state', 'lga', 'ward')`,
  sql`create index if not exists leaders_place_idx on leaders (level, place_key) where ended_at is null`,
  sql`create table if not exists leader_log (
    id          bigserial primary key,
    at          timestamptz not null default now(),
    actor_id    bigint references members (id) on delete set null,
    action      text not null,
    target_id   bigint references members (id) on delete set null,
    detail      jsonb not null default '{}'
  )`,
  sql`create index if not exists leader_log_at_idx on leader_log (at desc)`,
  /*
   * Three seats at every level (Coordinator, Secretary, Finance Director), and
   * polling units as the fifth level. Seats held before roles existed are
   * Coordinators. One person per seat, the Super Admin seat excepted.
   */
  sql`alter table leaders add column if not exists role text not null default 'coordinator'`,
  sql`alter table leaders drop constraint if exists leaders_role_check`,
  sql`alter table leaders add constraint leaders_role_check check (role in ('coordinator', 'secretary', 'finance'))`,
  sql`alter table leaders add column if not exists pu text`,
  sql`alter table leaders add column if not exists pu_code text`,
  sql`alter table leaders drop constraint if exists leaders_level_check`,
  sql`alter table leaders add constraint leaders_level_check check (level in ('super', 'national', 'state', 'lga', 'ward', 'pu'))`,
  sql`drop index if exists leaders_one_per_seat`,
  sql`create unique index if not exists leaders_one_per_role_seat on leaders (level, role, place_key) where ended_at is null and level <> 'super'`,
  /* Field reports leaders publish to their area's feed: the leader's title at the time. */
  sql`alter table posts add column if not exists dispatch text`,
  /* A leader (a member, not website staff) who closed a member report. */
  sql`alter table member_reports add column if not exists reviewed_by_member bigint references members (id) on delete set null`,

  /*
   * Meetings and gatherings called by leaders. A meeting is for the leaders
   * in the caller's area; a gathering is for every member there. RSVPs and
   * check-ins are one row per person.
   */
  sql`create table if not exists meetings (
    id           bigserial primary key,
    created_by   bigint references members (id) on delete set null,
    kind         text not null check (kind in ('meeting', 'gathering')),
    level        text not null check (level in ('national', 'state', 'lga', 'ward')),
    state        text,
    lga          text,
    ward_code    text,
    title        text not null,
    details      text not null default '',
    starts_at    timestamptz not null,
    minutes      int not null default 60 check (minutes between 15 and 1440),
    mode         text not null check (mode in ('online', 'physical')),
    location     text not null default '',
    link         text,
    cancelled_at timestamptz,
    created_at   timestamptz not null default now()
  )`,
  sql`create index if not exists meetings_starts_idx on meetings (starts_at desc)`,
  sql`create table if not exists meeting_rsvps (
    meeting_id     bigint not null references meetings (id) on delete cascade,
    member_id      bigint not null references members (id) on delete cascade,
    answer         text check (answer in ('yes', 'no', 'maybe')),
    checked_in_at  timestamptz,
    checked_in_by  bigint references members (id) on delete set null,
    updated_at     timestamptz not null default now(),
    primary key (meeting_id, member_id)
  )`,

  /*
   * Video meetings held in the app (mode 'room'): when the room opened and
   * closed, its recording (LiveKit egress to the Movement's storage), how
   * long each person was in it, and the transcript each speaker's phone made.
   */
  sql`alter table meetings drop constraint if exists meetings_mode_check`,
  sql`alter table meetings add constraint meetings_mode_check check (mode in ('online', 'physical', 'room'))`,
  sql`alter table meetings add column if not exists room_started_at timestamptz`,
  sql`alter table meetings add column if not exists room_ended_at timestamptz`,
  sql`alter table meetings add column if not exists recording_egress text`,
  sql`alter table meetings add column if not exists recording_status text`,
  sql`alter table meetings add column if not exists recording_url text`,
  sql`alter table meetings add column if not exists recording_started_at timestamptz`,
  sql`alter table meetings add column if not exists updated_at timestamptz`,
  sql`alter table meeting_rsvps add column if not exists joined_at timestamptz`,
  sql`alter table meeting_rsvps add column if not exists first_joined_at timestamptz`,
  sql`alter table meeting_rsvps add column if not exists left_at timestamptz`,
  sql`alter table meeting_rsvps add column if not exists seconds int not null default 0`,
  sql`alter table meeting_rsvps add column if not exists removed_at timestamptz`,
  sql`create table if not exists meeting_transcript (
    id          bigserial primary key,
    meeting_id  bigint not null references meetings (id) on delete cascade,
    member_id   bigint references members (id) on delete set null,
    speaker     text not null,
    body        text not null,
    line_ref    text,
    said_at     timestamptz not null,
    created_at  timestamptz not null default now(),
    unique (meeting_id, line_ref)
  )`,
  sql`create index if not exists meeting_transcript_idx on meeting_transcript (meeting_id, said_at)`,
  /* Meetings called at a polling unit, and the minutes the Secretary keeps. */
  sql`alter table meetings drop constraint if exists meetings_level_check`,
  sql`alter table meetings add constraint meetings_level_check check (level in ('national', 'state', 'lga', 'ward', 'pu'))`,
  sql`alter table meetings add column if not exists pu_code text`,
  sql`alter table meetings add column if not exists minutes_text text`,
  sql`alter table meetings add column if not exists minutes_by bigint references members (id) on delete set null`,
  sql`alter table meetings add column if not exists minutes_at timestamptz`,
  sql`alter table meetings add column if not exists rescheduled_at timestamptz`,
  sql`alter table meetings add column if not exists reminded_at timestamptz`,
  /*
   * Built for scale (a million members at once). How many Valiants live in
   * each place, counted by the stats cron every few minutes instead of on
   * every request. level is nation, state, lga, ward or pu; key is the
   * place's key ('' for the nation, 'State|LGA' for an LGA).
   */
  sql`create table if not exists place_stats (
    level       text not null,
    key         text not null,
    members     int not null default 0,
    new_week    int not null default 0,
    updated_at  timestamptz not null default now(),
    primary key (level, key)
  )`,
  // Unread counts and "anything new since I last read" look up by time inside one chat.
  sql`create index if not exists chat_messages_thread_time_idx on chat_messages (thread_id, created_at)`,
  // The calls sweep finds open calls without reading the whole calls table.
  sql`create index if not exists calls_open_idx on calls (created_at) where status in ('ringing', 'live')`,
  /*
   * Every reference to a member (and to a chat message or post) has an index,
   * so deleting an account or a message finds its rows directly instead of
   * reading whole tables: with millions of messages that read would take
   * minutes and hold up the database.
   */
  sql`create index if not exists chat_messages_sender_idx on chat_messages (sender_id)`,
  sql`create index if not exists chat_messages_reply_to_idx on chat_messages (reply_to) where reply_to is not null`,
  sql`create index if not exists chat_reactions_member_idx on chat_reactions (member_id)`,
  sql`create index if not exists chat_blocks_blocked_idx on chat_blocks (blocked_id)`,
  sql`create index if not exists calls_started_by_idx on calls (started_by)`,
  sql`create index if not exists post_likes_member_idx on post_likes (member_id)`,
  sql`create index if not exists post_comments_author_idx on post_comments (author_id)`,
  sql`create index if not exists post_reports_member_idx on post_reports (member_id)`,
  sql`create index if not exists post_saves_post_idx on post_saves (post_id)`,
  sql`create index if not exists stories_author_idx on stories (author_id)`,
  sql`create index if not exists story_views_member_idx on story_views (member_id)`,
  sql`create index if not exists notifications_actor_idx on notifications (actor_id) where actor_id is not null`,
  sql`create index if not exists cause_gifts_member_idx on cause_gifts (member_id)`,
  sql`create index if not exists meeting_rsvps_member_idx on meeting_rsvps (member_id)`,
  sql`create index if not exists meeting_transcript_member_idx on meeting_transcript (member_id) where member_id is not null`,
  sql`create index if not exists member_reports_reported_idx on member_reports (reported_id)`,
  sql`create index if not exists email_tokens_member_idx on email_tokens (member_id)`,
  sql`create index if not exists otp_challenges_member_idx on otp_challenges (member_id)`,
  sql`create index if not exists leader_log_actor_idx on leader_log (actor_id)`,
  sql`create index if not exists leader_log_target_idx on leader_log (target_id)`,
  sql`create index if not exists leaders_appointed_by_idx on leaders (appointed_by)`,
]);
console.log("Tables ready.");

const dataDir = process.env.FORMS_DATA_DIR || path.join(process.cwd(), "data");

for (const table of ["members", "choirs", "messages"]) {
  let lines;
  try {
    lines = (await readFile(path.join(dataDir, `${table}.jsonl`), "utf8")).split("\n").filter(Boolean);
  } catch (error) {
    if (error.code === "ENOENT") continue;
    throw error;
  }

  let imported = 0;
  for (const line of lines) {
    const { kind, receivedAt, reference = null, ninHash = null, ...data } = JSON.parse(line);
    const at = receivedAt ?? new Date().toISOString();
    const rows =
      table === "members"
        ? await sql`insert into members (reference, received_at, phone, nin_hash, data)
                    values (${reference}, ${at}, ${data.phone ?? ""}, ${ninHash}, ${JSON.stringify(data)})
                    on conflict do nothing returning id`
        : await sql.query(
            `insert into ${table} (reference, received_at, data) values ($1, $2, $3)
             on conflict do nothing returning id`,
            [reference, at, JSON.stringify(data)]
          );
    imported += rows.length;
  }

  // New references count on from the highest number already handed out. The
  // counter only ever moves forward: a deleted member's number is never
  // issued to someone else, however often this script runs.
  const [{ seq }] = await sql.query(`select pg_get_serial_sequence('${table}', 'id') as seq`);
  const [{ next }] = await sql.query(`select last_value + case when is_called then 1 else 0 end as next from ${seq}`);
  await sql.query(
    `select setval('${seq}',
       greatest(
         $1::bigint,
         coalesce((select max(id) from ${table}), 0) + 1,
         coalesce((select max(substring(reference from '(\\d+)$')::bigint) from ${table}), 0) + 1
       ), false)`,
    [next]
  );
  console.log(`${table}: imported ${imported} of ${lines.length} from ${table}.jsonl`);
}
