/**
 * Everything the dashboard reads and changes, done in Postgres so it stays
 * fast with hundreds of thousands of members.
 *
 * Every member query goes through `scope(admin)`: a coordinator only ever
 * sees their own state, whatever filters the browser sends. Days are counted
 * in Nigerian time, so "today" means today in Lagos, not on the server.
 */

import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { ninVerified } from "@/lib/nin-check";
import { ageOn } from "@/lib/submissions";
import { moderationCount } from "@/lib/admin/moderation";

export const TOTAL_POLLING_UNITS = 176623;
export const TOTAL_WARDS = 8809;
export const PAGE_SIZE = 25;

const TZ = "Africa/Lagos";
const LOCAL_DAY = `(m.received_at at time zone '${TZ}')::date`;
const TODAY = `(now() at time zone '${TZ}')::date`;

/** Collects SQL conditions with numbered parameters. */
class Where {
  constructor() {
    this.parts = [];
    this.params = [];
  }
  add(sql, ...values) {
    let text = sql;
    for (const v of values) {
      this.params.push(v);
      text = text.replace("?", `$${this.params.length}`);
    }
    this.parts.push(text);
    return this;
  }
  get sql() {
    return this.parts.length ? this.parts.join(" and ") : "true";
  }
}

function scope(admin, where = new Where()) {
  if (admin.role === "coordinator") where.add("m.data->>'state' = ?", admin.state ?? "");
  return where;
}

const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

function memberFilters(admin, { q = "", state = "", status = "", nin = "" } = {}) {
  const where = scope(admin);
  if (state && admin.role !== "coordinator") where.add("m.data->>'state' = ?", state);
  if (["pending", "verified", "rejected"].includes(status)) where.add("m.status = ?", status);
  if (nin === "yes") where.add("m.nin_hash is not null");
  if (nin === "no") where.add("m.nin_hash is null");
  const term = q.trim();
  if (term) {
    const like = `%${likeEscape(term)}%`;
    const digits = term.replace(/\D/g, "").replace(/^0/, "");
    where.add(
      `(m.data->>'name' ilike ? or m.reference ilike ? or m.data->>'occupation' ilike ? or m.data->>'lga' ilike ?
        or m.data->>'ward' ilike ? or m.data->>'pollingUnit' ilike ?${digits.length >= 4 ? " or m.phone like ?" : ""})`,
      like,
      like,
      like,
      like,
      like,
      like,
      ...(digits.length >= 4 ? [`%${digits}%`] : [])
    );
  }
  return where;
}

/** A member as the browser may see them: the NIN fingerprint never leaves the server. */
function toMember(r) {
  const d = r.data ?? {};
  return {
    ...d,
    id: Number(r.id),
    reference: r.reference,
    phone: r.phone,
    receivedAt: new Date(r.received_at).toISOString(),
    hasNin: Boolean(r.has_nin),
    ninVerified: ninVerified({ nin_hash: r.has_nin, data: d }),
    status: r.status,
    statusNote: r.status_note,
    reviewedAt: r.reviewed_at ? new Date(r.reviewed_at).toISOString() : null,
    reviewer: r.reviewer,
    name:
      d.name ||
      [d.firstName, d.middleName, d.lastName].filter(Boolean).join(" ") ||
      (r.has_nin ? `NIN ••${d.ninLast4}` : "Unnamed member"),
    // From the date of birth where there is one, so it stays right year after year.
    age: d.dateOfBirth ? ageOn(d.dateOfBirth) : Number.isFinite(d.age) ? d.age : null,
  };
}

/** A member's age today: from their date of birth, else the age they gave. */
const AGE_SQL = `coalesce(
  case when m.data->>'dateOfBirth' ~ '^\\d{4}-\\d{2}-\\d{2}$' then date_part('year', age(current_date, (m.data->>'dateOfBirth')::date))::int end,
  case when m.data->>'age' ~ '^\\d+$' then (m.data->>'age')::int end)`;

const MEMBER_COLUMNS = `m.id, m.reference, m.phone, m.received_at, m.data, m.status, m.status_note, m.reviewed_at,
  (m.nin_hash is not null) as has_nin, a.name as reviewer`;

export async function listMembers(admin, filters, { page = 0, all = false } = {}) {
  const where = memberFilters(admin, filters);
  const safePage = Number.isSafeInteger(page) ? Math.min(Math.max(0, page), 100_000) : 0;
  const limit = all ? "" : `limit ${PAGE_SIZE} offset ${safePage * PAGE_SIZE}`;
  const [rows, [{ total }]] = await Promise.all([
    db().query(
      `select ${MEMBER_COLUMNS} from members m left join admins a on a.id = m.reviewed_by
       where ${where.sql} order by m.received_at desc ${limit}`,
      where.params
    ),
    db().query(`select count(*)::int as total from members m where ${where.sql}`, where.params),
  ]);
  return { rows: rows.map(toMember), total };
}

/** States that have members, for the filter list. */
export async function memberStates(admin) {
  const where = scope(admin);
  const rows = await db().query(
    `select distinct m.data->>'state' as state from members m where ${where.sql} and m.data->>'state' <> '' order by 1`,
    where.params
  );
  return rows.map((r) => r.state);
}

/** Changes a member's status; returns false if the admin may not touch this member. */
export async function reviewMember(admin, id, status, note) {
  const where = scope(admin).add("m.id = ?", id);
  const rows = await db().query(
    `update members m set status = $${where.params.length + 1}, status_note = $${where.params.length + 2},
       reviewed_by = $${where.params.length + 3}, reviewed_at = now()
     where ${where.sql} returning m.reference`,
    [...where.params, status, note || null, admin.id]
  );
  return rows[0]?.reference ?? false;
}

export async function overview(admin) {
  const where = scope(admin);
  const p = where.params;
  const w = where.sql;

  const [[c], daily, weekdays, byState, occupations, ageBands, newest] = await Promise.all([
    db().query(
      `select count(*)::int as total,
         count(*) filter (where ${LOCAL_DAY} > ${TODAY} - 30)::int as last30,
         count(*) filter (where ${LOCAL_DAY} > ${TODAY} - 60 and ${LOCAL_DAY} <= ${TODAY} - 30)::int as prev30,
         count(*) filter (where ${LOCAL_DAY} > ${TODAY} - 7)::int as this_week,
         count(*) filter (where ${LOCAL_DAY} > ${TODAY} - 14 and ${LOCAL_DAY} <= ${TODAY} - 7)::int as last_week,
         count(*) filter (where ${LOCAL_DAY} = ${TODAY})::int as today,
         count(*) filter (where m.nin_hash is not null)::int as with_nin,
         count(*) filter (where m.status = 'verified')::int as verified,
         count(*) filter (where m.status = 'pending')::int as pending,
         count(*) filter (where m.status = 'rejected')::int as rejected,
         count(distinct nullif(m.data->>'pollingUnitCode', ''))::int as units,
         count(distinct case when m.data->>'ward' <> '' then coalesce(nullif(m.data->>'wardCode', ''),
           concat_ws('/', m.data->>'state', m.data->>'lga', m.data->>'ward')) end)::int as wards,
         count(distinct nullif(m.data->>'state', ''))::int as states,
         percentile_disc(0.5) within group (order by ${AGE_SQL})
           filter (where ${AGE_SQL} is not null) as median_age
       from members m where ${w}`,
      p
    ),
    db().query(
      `select g::date as day, count(m.id)::int as count
       from generate_series(${TODAY} - 179, ${TODAY}, interval '1 day') g
       left join members m on ${LOCAL_DAY} = g::date and ${w}
       group by g order by g`,
      p
    ),
    db().query(
      `select extract(dow from ${LOCAL_DAY})::int as dow, count(*)::int as count
       from members m where ${w} and ${LOCAL_DAY} > ${TODAY} - 90 group by 1`,
      p
    ),
    db().query(
      `select m.data->>'${admin.role === "coordinator" ? "lga" : "state"}' as label, count(*)::int as count
       from members m where ${w} and coalesce(m.data->>'${admin.role === "coordinator" ? "lga" : "state"}', '') <> ''
       group by 1 order by 2 desc, 1 limit 8`,
      p
    ),
    db().query(
      `select initcap(lower(trim(m.data->>'occupation'))) as label, count(*)::int as count
       from members m where ${w} and trim(coalesce(m.data->>'occupation', '')) <> ''
       group by 1 order by 2 desc, 1 limit 6`,
      p
    ),
    db().query(
      `select case when a < 25 then 0 when a < 35 then 1 when a < 45 then 2 when a < 55 then 3 when a < 65 then 4 else 5 end as band,
         count(*)::int as count
       from (select ${AGE_SQL} as a from members m where ${w}) t where a is not null group by 1`,
      p
    ),
    db().query(
      `select ${MEMBER_COLUMNS} from members m left join admins a on a.id = m.reviewed_by
       where ${w} order by m.received_at desc limit 6`,
      p
    ),
  ]);

  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const bands = ["18 to 24", "25 to 34", "35 to 44", "45 to 54", "55 to 64", "65+"];
  return {
    total: c.total,
    last30: c.last30,
    prev30: c.prev30,
    thisWeek: c.this_week,
    lastWeek: c.last_week,
    today: c.today,
    withNin: c.with_nin,
    verified: c.verified,
    pending: c.pending,
    rejected: c.rejected,
    units: c.units,
    wards: c.wards,
    states: c.states,
    medianAge: c.median_age,
    daily: daily.map((d) => ({ day: new Date(d.day).getTime(), count: d.count })),
    weekdays: dow.map((label, i) => ({ label, count: weekdays.find((r) => r.dow === i)?.count ?? 0 })),
    byPlace: byState,
    occupations,
    ageBands: bands.map((label, i) => ({ label, count: ageBands.find((r) => r.band === i)?.count ?? 0 })),
    newest: newest.map(toMember),
  };
}

/* ── Messages and choirs ─────────────────────────────────────────────────── */

const plain = (r) => ({
  ...r.data,
  id: Number(r.id),
  reference: r.reference,
  receivedAt: new Date(r.received_at).toISOString(),
});

export async function listMessages({ handled } = {}) {
  const filter = handled === undefined ? "" : handled ? "where m.handled_at is not null" : "where m.handled_at is null";
  const rows = await db().query(
    `select m.id, m.reference, m.received_at, m.data, m.handled_at, a.name as handler
     from messages m left join admins a on a.id = m.handled_by ${filter} order by m.received_at desc limit 500`
  );
  return rows.map((r) => ({ ...plain(r), handledAt: r.handled_at ? new Date(r.handled_at).toISOString() : null, handler: r.handler }));
}

export async function setMessageHandled(admin, id, handled) {
  const rows = handled
    ? await db()`update messages set handled_at = now(), handled_by = ${admin.id} where id = ${id} returning id`
    : await db()`update messages set handled_at = null, handled_by = null where id = ${id} returning id`;
  return rows.length > 0;
}

export async function listChoirs() {
  const rows = await db()`select id, reference, received_at, data from choirs order by received_at desc limit 1000`;
  return rows.map(plain);
}

/** Sidebar badges: what's waiting for this admin. Cached so layout and page share one query. */
export const counts = cache(async function counts(admin) {
  const where = scope(admin).add("m.status = 'pending'");
  const [[pending], [unread], reports] = await Promise.all([
    db().query(`select count(*)::int as n from members m where ${where.sql}`, where.params),
    admin.role === "coordinator" ? [{ n: 0 }] : db()`select count(*)::int as n from messages where handled_at is null`,
    moderationCount(admin).catch(() => 0),
  ]);
  return { pending: pending.n, unread: unread.n, reports };
});

/* ── Team and activity ──────────────────────────────────────────────────── */

export async function listAdmins() {
  const rows = await db()`
    select a.id, a.email, a.name, a.role, a.state, a.active, a.must_change_password, a.created_at, a.last_login_at,
      (select count(*) from admin_sessions s where s.admin_id = a.id and s.expires_at > now())::int as sessions
    from admins a order by a.active desc, a.role, a.name`;
  return rows.map((r) => ({
    id: Number(r.id),
    email: r.email,
    name: r.name,
    role: r.role,
    state: r.state,
    active: r.active,
    invited: r.must_change_password,
    createdAt: new Date(r.created_at).toISOString(),
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
    sessions: r.sessions,
  }));
}

export async function listSessions(adminId) {
  const rows = await db()`
    select token_hash, created_at, last_seen_at, user_agent, ip from admin_sessions
    where admin_id = ${adminId} and expires_at > now() order by last_seen_at desc`;
  return rows.map((r) => ({
    hash: r.token_hash,
    createdAt: new Date(r.created_at).toISOString(),
    lastSeenAt: new Date(r.last_seen_at).toISOString(),
    userAgent: r.user_agent,
    ip: r.ip,
  }));
}

export async function listActivity(limit = 200) {
  const rows = await db()`
    select l.id, l.at, l.action, l.target, l.detail, a.name, a.email
    from audit_log l left join admins a on a.id = l.admin_id order by l.at desc limit ${limit}`;
  return rows.map((r) => ({
    id: Number(r.id),
    at: new Date(r.at).toISOString(),
    action: r.action,
    target: r.target,
    detail: r.detail,
    who: r.name ?? "System",
    email: r.email,
  }));
}
