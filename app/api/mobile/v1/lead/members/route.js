import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaOf, rosterView } from "@/lib/leaders";
import { reply } from "@/lib/mobile-api";

const VIEWS = ["all", "pending", "verified", "rejected", "recent", "active", "leaders"];
const PAGE = 30;

/**
 * GET /lead/members?view=&q=&state=&lga=&wardCode=&page=
 * The member database, only ever inside the leader's own area. The optional
 * state/LGA/ward narrow it further; they can never widen it.
 */
export const GET = withLeader(async (request, _member, leader) => {
  const url = new URL(request.url);
  const view = VIEWS.includes(url.searchParams.get("view")) ? url.searchParams.get("view") : "all";
  const q = (url.searchParams.get("q") || "").trim().slice(0, 60).toLowerCase();
  const like = q ? `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : null;
  const digits = q.replace(/\D/g, "");
  const phoneLike = digits.length >= 4 ? `%${digits.replace(/^0/, "")}%` : null;
  const page = Math.min(Math.max(Number.parseInt(url.searchParams.get("page") || "0", 10) || 0, 0), 500);
  const a = areaOf(leader);
  const narrow = {
    state: url.searchParams.get("state") || null,
    lga: url.searchParams.get("lga") || null,
    wardCode: url.searchParams.get("wardCode") || null,
  };

  const rows = await db()`
    select m.*, l.level as leader_level, l.role as leader_role, count(*) over ()::int as total_count
    from members m
    left join leaders l on l.member_id = m.id and l.ended_at is null
    where (${a.state}::text is null or m.data->>'state' = ${a.state})
      and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
      and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
      and (${narrow.state}::text is null or m.data->>'state' = ${narrow.state})
      and (${narrow.lga}::text is null or m.data->>'lga' = ${narrow.lga})
      and (${narrow.wardCode}::text is null or m.data->>'wardCode' = ${narrow.wardCode})
      and (${view} <> 'pending' or m.status = 'pending')
      and (${view} <> 'verified' or m.status = 'verified')
      and (${view} <> 'rejected' or m.status = 'rejected')
      and (${view} <> 'recent' or m.received_at > now() - interval '30 days')
      and (${view} <> 'active' or m.last_seen_at > now() - interval '30 days')
      and (${view} <> 'leaders' or l.id is not null)
      and (${like}::text is null
        or lower(m.data->>'name') like ${like}
        or lower(coalesce(m.reference, '')) like ${like}
        or lower(coalesce(m.username, '')) like ${like}
        or lower(coalesce(m.email, '')) like ${like}
        or (${phoneLike}::text is not null and m.phone like ${phoneLike}))
    order by case when ${view} = 'active' then m.last_seen_at end desc nulls last,
      m.received_at desc, m.id desc
    limit ${PAGE + 1} offset ${page * PAGE}`;

  return reply({
    members: rows.slice(0, PAGE).map(rosterView),
    total: rows[0]?.total_count ?? 0,
    next: rows.length > PAGE ? page + 1 : null,
  });
}, "members");
