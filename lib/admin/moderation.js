/**
 * The moderation queue: posts members reported or the word filter flagged,
 * and reports about members. Coordinators see only their own state.
 */

import "server-only";
import { db } from "@/lib/db";

const stateOf = (admin) => (admin.role === "coordinator" ? admin.state ?? "" : null);

/** Visible posts with open reports or automatic flags, most reported first. */
export async function reportedPosts(admin) {
  const state = stateOf(admin);
  const rows = await db()`
    select p.id, p.body, p.scope, p.created_at, p.flag_reasons, p.flagged_at,
      m.id as author_id, m.reference as author_ref, m.data->>'name' as author_name, m.data->>'state' as author_state,
      (select count(*)::int from post_reports r where r.post_id = p.id) as reports,
      (select array_agg(distinct r.reason) from post_reports r where r.post_id = p.id and r.reason is not null) as reasons,
      (select count(*)::int from post_media pm where pm.post_id = p.id) as photos
    from posts p join members m on m.id = p.author_id
    where p.hidden_at is null
      and (p.flagged_at is not null or exists (select 1 from post_reports r where r.post_id = p.id))
      and (${state}::text is null or m.data->>'state' = ${state}::text)
    order by reports desc, p.created_at desc
    limit 200`;
  return rows.map((r) => ({
    id: Number(r.id),
    body: r.body,
    scope: r.scope,
    createdAt: new Date(r.created_at).toISOString(),
    flags: r.flag_reasons ?? [],
    reports: r.reports,
    reasons: (r.reasons ?? []).filter(Boolean),
    photos: r.photos,
    author: { id: Number(r.author_id), reference: r.author_ref, name: r.author_name || "A Valiant", state: r.author_state },
  }));
}

/** Open reports about members, newest first. */
export async function memberReports(admin, { status = "open" } = {}) {
  const state = stateOf(admin);
  const rows = await db()`
    select r.*, t.reference as reported_ref, t.data->>'name' as reported_name, t.data->>'state' as reported_state, t.phone as reported_phone,
      f.data->>'name' as reporter_name, f.reference as reporter_ref,
      (select count(*)::int from member_reports x where x.reported_id = r.reported_id) as total
    from member_reports r
    join members t on t.id = r.reported_id
    left join members f on f.id = r.reporter_id
    where r.status = ${status} and (${state}::text is null or t.data->>'state' = ${state}::text)
    order by r.created_at desc
    limit 200`;
  return rows.map((r) => ({
    id: Number(r.id),
    reason: r.reason,
    details: r.details,
    createdAt: new Date(r.created_at).toISOString(),
    total: r.total,
    reported: { id: Number(r.reported_id), reference: r.reported_ref, name: r.reported_name || "A Valiant", state: r.reported_state, phone: r.reported_phone },
    reporter: r.reporter_ref ? { reference: r.reporter_ref, name: r.reporter_name || "A Valiant" } : null,
  }));
}

/** Hides a post (members stop seeing it) or clears its reports. Returns the post id if it was in reach. */
export async function moderatePost(admin, postId, action) {
  const state = stateOf(admin);
  const [post] = await db()`select p.id from posts p join members m on m.id = p.author_id
    where p.id = ${postId} and (${state}::text is null or m.data->>'state' = ${state}::text)`;
  if (!post) return null;
  if (action === "hide") await db()`update posts set hidden_at = now() where id = ${postId}`;
  else {
    await db()`delete from post_reports where post_id = ${postId}`;
    await db()`update posts set flagged_at = null, flag_reasons = null where id = ${postId}`;
  }
  return postId;
}

/** Closes a member report as actioned or dismissed. Returns the report id if it was in reach. */
export async function closeMemberReport(admin, reportId, outcome) {
  const state = stateOf(admin);
  const [row] = await db()`
    update member_reports r set status = ${outcome}, reviewed_at = now(), reviewed_by = ${admin.id}
    from members t
    where r.id = ${reportId} and t.id = r.reported_id and r.status = 'open'
      and (${state}::text is null or t.data->>'state' = ${state}::text)
    returning r.id`;
  return row ? Number(row.id) : null;
}

export async function moderationCount(admin) {
  const state = stateOf(admin);
  const [r] = await db()`
    select
      (select count(*)::int from posts p join members m on m.id = p.author_id
        where p.hidden_at is null and (p.flagged_at is not null or exists (select 1 from post_reports x where x.post_id = p.id))
          and (${state}::text is null or m.data->>'state' = ${state}::text)) +
      (select count(*)::int from member_reports r join members t on t.id = r.reported_id
        where r.status = 'open' and (${state}::text is null or t.data->>'state' = ${state}::text)) as n`;
  return r.n;
}
