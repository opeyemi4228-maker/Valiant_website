import { db } from "@/lib/db";
import { mediaBase, postView } from "@/lib/feed";
import { withLeader } from "@/lib/lead-api";
import { areaOf } from "@/lib/leaders";
import { reply } from "@/lib/mobile-api";

const FILTERS = ["all", "flagged", "reported", "hidden", "pinned", "dispatches"];
const PAGE = 20;

/**
 * GET /lead/feed?filter=&page=: the feed monitor. Only posts written to an
 * audience inside the leader's area: a Ward Coordinator sees their ward's posts,
 * a State Coordinator every post written to their state, its LGAs and wards.
 * National posts are moderated nationally.
 */
export const GET = withLeader(async (request, _member, leader) => {
  const url = new URL(request.url);
  const filter = FILTERS.includes(url.searchParams.get("filter")) ? url.searchParams.get("filter") : "all";
  const page = Math.min(Math.max(Number.parseInt(url.searchParams.get("page") || "0", 10) || 0, 0), 200);
  const a = areaOf(leader);

  const rows = await db()`
    select p.*, m.data->>'name' as author_name, m.data->>'ward' as author_ward, m.data->>'lga' as author_lga,
      m.data->>'state' as author_state, m.status as author_status, m.photo_id as author_photo,
      (select count(*) from post_reports r where r.post_id = p.id)::int as report_count,
      coalesce((select json_agg(json_build_object('id', pm.id, 'width', pm.width, 'height', pm.height) order by pm.position)
        from post_media pm where pm.post_id = p.id), '[]'::json) as media
    from posts p join members m on m.id = p.author_id
    where (${a.state}::text is null or (p.scope <> 'nation' and m.data->>'state' = ${a.state}))
      and (${a.lga}::text is null or (p.scope in ('lga', 'ward') and m.data->>'lga' = ${a.lga}))
      and (${a.wardCode}::text is null or (p.scope = 'ward' and p.scope_key = ${a.wardCode})) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
      and (${filter} = 'hidden') = (p.hidden_at is not null)
      and (${filter} <> 'flagged' or p.flagged_at is not null)
      and (${filter} <> 'pinned' or p.pinned_at is not null)
      and (${filter} <> 'dispatches' or p.dispatch is not null)
      and (${filter} <> 'reported' or exists (select 1 from post_reports r where r.post_id = p.id))
    order by p.created_at desc, p.id desc
    limit ${PAGE + 1} offset ${page * PAGE}`;

  const base = mediaBase(request);
  return reply({
    posts: rows.slice(0, PAGE).map((r) => ({
      ...postView(r, leader.member_id, base),
      moderation: {
        hidden: Boolean(r.hidden_at),
        flagged: Boolean(r.flagged_at),
        flagReasons: r.flag_reasons ?? [],
        reports: r.report_count,
        audience: r.scope,
      },
    })),
    next: rows.length > PAGE ? page + 1 : null,
  });
}, "moderate");
