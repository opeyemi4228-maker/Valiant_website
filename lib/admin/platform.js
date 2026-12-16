/**
 * What the super admin sees beyond registrations: the money in the Valiant
 * app (wallets, deposits, withdrawals, monthly dues and gifts to causes) and
 * how the app is used (sign-ins, phones, posts, chats, calls and meetings).
 *
 * Every figure comes from its own query, and a query that fails (a table not
 * yet created on this database, say) gives null for that section only, so one
 * missing piece never blanks the whole page.
 */

import "server-only";
import { db } from "@/lib/db";
import { periodOf } from "@/lib/wallet";

const TZ = "Africa/Lagos";
const MONTH_START = `date_trunc('month', now() at time zone '${TZ}')`;
const LOCAL = (col) => `(${col} at time zone '${TZ}')`;

async function safe(label, run, fallback = null) {
  try {
    return await run();
  } catch (error) {
    console.error(`[admin] ${label} unavailable:`, error.message);
    return fallback;
  }
}

const q = (sql, params = []) => db().query(sql, params);
const one = async (sql, params) => (await q(sql, params))[0];
const num = (v) => Number(v ?? 0);

/** The last `n` dues periods, oldest first: ["2026-01", …]. */
function lastPeriods(n, now = new Date()) {
  const out = [];
  const [y, m] = periodOf(now).split("-").map(Number);
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 15));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export async function moneyOverview() {
  const period = periodOf();
  const periods = lastPeriods(12);
  const [wallets, flows, pending, dues, duesTrend, treasuries, causes, accounts] = await Promise.all([
    safe("wallets", () =>
      one(`select coalesce(sum(balance_kobo), 0)::bigint as held, count(*) filter (where balance_kobo > 0)::int as funded, count(*)::int as wallets from wallets`)
    ),
    safe("ledger totals", () =>
      one(
        `select
           coalesce(sum(amount_kobo) filter (where kind = 'deposit'), 0)::bigint as deposits,
           coalesce(sum(amount_kobo) filter (where kind = 'deposit' and ${LOCAL("created_at")} >= ${MONTH_START}), 0)::bigint as deposits_month,
           coalesce(-sum(amount_kobo) filter (where kind = 'withdrawal'), 0)::bigint as withdrawals,
           coalesce(-sum(amount_kobo) filter (where kind = 'withdrawal' and ${LOCAL("created_at")} >= ${MONTH_START}), 0)::bigint as withdrawals_month,
           coalesce(-sum(amount_kobo) filter (where kind = 'dues'), 0)::bigint as dues,
           coalesce(-sum(amount_kobo) filter (where kind = 'gift'), 0)::bigint as gifts,
           coalesce(sum(amount_kobo) filter (where kind = 'reward'), 0)::bigint as rewards,
           count(distinct member_id) filter (where kind = 'deposit')::int as depositors
         from wallet_ledger where status = 'success'`
      )
    ),
    safe("pending and failed", () =>
      one(
        `select count(*) filter (where kind = 'withdrawal' and status = 'pending')::int as withdrawals,
           coalesce(-sum(amount_kobo) filter (where kind = 'withdrawal' and status = 'pending'), 0)::bigint as withdrawals_kobo,
           count(*) filter (where status = 'failed' and created_at > now() - interval '30 days')::int as failed30
         from wallet_ledger`
      )
    ),
    safe("dues this month", () =>
      one(
        `select count(*) filter (where period = $1)::int as payers, coalesce(sum(amount_kobo) filter (where period = $1), 0)::bigint as kobo,
           count(*) filter (where period = $2)::int as payers_before,
           count(distinct member_id)::int as ever
         from dues_charges`,
        [period, periods.at(-2)]
      )
    ),
    safe(
      "dues by month",
      async () => {
        const rows = await q(`select period, count(*)::int as payers, sum(amount_kobo)::bigint as kobo from dues_charges where period = any($1) group by period`, [periods]);
        const by = new Map(rows.map((r) => [r.period, r]));
        return periods.map((p) => ({ period: p, payers: num(by.get(p)?.payers), kobo: num(by.get(p)?.kobo) }));
      },
      []
    ),
    safe("treasuries", () => q(`select level, count(*)::int as places, coalesce(sum(balance_kobo), 0)::bigint as kobo from treasuries group by level`), []),
    safe(
      "causes",
      () => q(`select id, title, level, goal_kobo, raised_kobo, donors, active, ends_at from causes order by active desc, created_at desc limit 12`),
      []
    ),
    safe("account numbers", () => one(`select count(*)::int as n from reserved_accounts`)),
  ]);

  return {
    period,
    wallets: wallets && { held: num(wallets.held), funded: wallets.funded, total: wallets.wallets },
    flows: flows && Object.fromEntries(Object.entries(flows).map(([k, v]) => [k, num(v)])),
    pending: pending && { withdrawals: pending.withdrawals, withdrawalsKobo: num(pending.withdrawals_kobo), failed30: pending.failed30 },
    dues: dues && { payers: dues.payers, kobo: num(dues.kobo), payersBefore: dues.payers_before, ever: dues.ever },
    duesTrend,
    treasuries: ["national", "state", "lga", "ward"].map((level) => {
      const t = treasuries.find((r) => r.level === level);
      return { level, places: t?.places ?? 0, kobo: num(t?.kobo) };
    }),
    causes: causes.map((c) => ({ id: Number(c.id), title: c.title, level: c.level, goal: num(c.goal_kobo), raised: num(c.raised_kobo), donors: c.donors, active: c.active, endsAt: c.ends_at })),
    accounts: accounts?.n ?? null,
  };
}

const LEDGER_KINDS = ["deposit", "withdrawal", "dues", "gift", "reward", "reversal"];
const LEDGER_STATUSES = ["pending", "success", "failed"];

/** Wallet movements, newest first, with whose they are. `all` for the CSV export. */
export async function listTransactions({ kind = "", status = "", q: term = "" } = {}, { all = false } = {}) {
  const where = [];
  const params = [];
  if (LEDGER_KINDS.includes(kind)) where.push(`l.kind = $${params.push(kind)}`);
  if (LEDGER_STATUSES.includes(status)) where.push(`l.status = $${params.push(status)}`);
  if (term.trim()) {
    const like = `%${term.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const i = params.push(like);
    where.push(`(m.data->>'name' ilike $${i} or m.reference ilike $${i} or m.phone ilike $${i} or l.reference ilike $${i})`);
  }
  const rows = await safe(
    "transactions",
    () =>
      q(
        `select l.id, l.kind, l.amount_kobo, l.status, l.reference, l.provider_ref, l.detail, l.created_at, l.settled_at,
           m.reference as member_ref, m.phone, m.data->>'name' as name, m.data->>'state' as state
         from wallet_ledger l left join members m on m.id = l.member_id
         ${where.length ? `where ${where.join(" and ")}` : ""}
         order by l.created_at desc ${all ? "limit 50000" : "limit 60"}`,
        params
      ),
    []
  );
  return rows.map((r) => ({
    id: Number(r.id),
    kind: r.kind,
    amount: num(r.amount_kobo),
    status: r.status,
    reference: r.reference,
    providerRef: r.provider_ref,
    note: r.detail?.period ?? r.detail?.bankName ?? r.detail?.cause ?? "",
    at: new Date(r.created_at).toISOString(),
    settledAt: r.settled_at ? new Date(r.settled_at).toISOString() : null,
    member: r.member_ref ? { reference: r.member_ref, name: r.name || "", phone: r.phone, state: r.state || "" } : null,
  }));
}

/** Who paid dues in a month (YYYY-MM), for the CSV export. */
export async function listDuesPayers(period = periodOf()) {
  const p = /^\d{4}-\d{2}$/.test(period) ? period : periodOf();
  const rows = await safe(
    "dues payers",
    () =>
      q(
        `select d.period, d.amount_kobo, d.created_at, m.reference, m.phone, m.data->>'name' as name, m.data->>'state' as state, m.data->>'lga' as lga, m.data->>'ward' as ward
         from dues_charges d left join members m on m.id = d.member_id where d.period = $1 order by d.created_at`,
        [p]
      ),
    []
  );
  return rows.map((r) => ({ ...r, naira: num(r.amount_kobo) / 100, paidAt: new Date(r.created_at).toISOString() }));
}

export async function appOverview() {
  const [people, platforms, content, chats, calls, meetings, safety, daily, recent] = await Promise.all([
    safe("app members", () =>
      one(
        `select count(distinct member_id)::int as signed_in,
           count(distinct member_id) filter (where last_seen_at > now() - interval '1 day')::int as day,
           count(distinct member_id) filter (where last_seen_at > now() - interval '7 days')::int as week,
           count(distinct member_id) filter (where last_seen_at > now() - interval '30 days')::int as month
         from member_sessions where expires_at > now()`
      )
    ),
    safe(
      "phones",
      () =>
        q(
          `select coalesce(nullif(platform, ''), 'other') as platform, count(distinct member_id)::int as members,
             count(*) filter (where expo_token is not null)::int as push
           from member_devices group by 1 order by 2 desc`
        ),
      []
    ),
    safe("posts", () =>
      one(
        `select (select count(*) from posts)::int as posts,
           (select count(*) from posts where created_at > now() - interval '7 days')::int as posts_week,
           (select coalesce(sum(like_count), 0) from posts)::int as likes,
           (select coalesce(sum(comment_count), 0) from posts)::int as comments,
           (select count(*) from stories where created_at > now() - interval '24 hours')::int as stories_live,
           (select count(distinct author_id) from posts where created_at > now() - interval '30 days')::int as posters_month`
      )
    ),
    safe("chats", () =>
      one(
        `select (select count(*) from chat_threads)::int as threads,
           (select count(*) from chat_messages where deleted_at is null)::int as messages,
           (select count(*) from chat_messages where created_at > now() - interval '7 days')::int as messages_week`
      )
    ),
    safe("calls", () =>
      one(
        `select count(*)::int as total, count(*) filter (where created_at > now() - interval '7 days')::int as week,
           count(*) filter (where video)::int as video, count(*) filter (where kind = 'huddle')::int as huddles,
           count(*) filter (where status = 'missed')::int as missed,
           coalesce(round(avg(extract(epoch from (ended_at - answered_at)) / 60) filter (where answered_at is not null and ended_at is not null)), 0)::int as avg_minutes
         from calls`
      )
    ),
    safe("meetings", () =>
      one(
        `select count(*) filter (where cancelled_at is null and starts_at > now())::int as upcoming,
           count(*) filter (where cancelled_at is null and starts_at <= now())::int as held,
           count(*) filter (where kind = 'gathering')::int as gatherings,
           count(*) filter (where cancelled_at is not null)::int as cancelled
         from meetings`
      )
    ),
    safe("reports", () =>
      one(
        `select (select count(*) from member_reports where status = 'open')::int as members,
           (select count(*) from posts where flagged_at is not null and hidden_at is null)::int as posts`
      )
    ),
    safe(
      "daily activity",
      async () => {
        const rows = await q(
          `select d::date as day, coalesce(p.n, 0)::int as posts, coalesce(c.n, 0)::int as messages
           from generate_series(${LOCAL("now()")}::date - 13, ${LOCAL("now()")}::date, interval '1 day') d
           left join (select ${LOCAL("created_at")}::date as day, count(*) as n from posts where created_at > now() - interval '15 days' group by 1) p on p.day = d::date
           left join (select ${LOCAL("created_at")}::date as day, count(*) as n from chat_messages where created_at > now() - interval '15 days' group by 1) c on c.day = d::date
           order by 1`
        );
        return rows.map((r) => ({ day: new Date(r.day).toISOString().slice(0, 10), posts: r.posts, messages: r.messages }));
      },
      []
    ),
    safe(
      "recent sign-ins",
      () =>
        q(
          `select s.created_at, s.last_seen_at, s.platform, s.device, m.reference, m.data->>'name' as name, m.data->>'state' as state
           from member_sessions s join members m on m.id = s.member_id
           order by s.created_at desc limit 15`
        ),
      []
    ),
  ]);

  return {
    people,
    platforms,
    content,
    chats,
    calls,
    meetings,
    safety,
    daily,
    recent: recent.map((r) => ({
      at: new Date(r.created_at).toISOString(),
      lastSeen: new Date(r.last_seen_at).toISOString(),
      platform: r.platform || "",
      device: r.device || "",
      reference: r.reference,
      name: r.name || "",
      state: r.state || "",
    })),
  };
}
