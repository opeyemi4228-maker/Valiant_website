import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaOf, titleOf } from "@/lib/leaders";
import { reply } from "@/lib/mobile-api";

const WORDS = {
  "leader.appoint": "appointed",
  "leader.remove": "removed",
  "leader.step_down": "stepped down",
  "member.verify": "verified",
  "member.reject": "did not approve",
  "member.reopen": "sent back to pending",
  "members.export": "exported the member list",
  "dispatch": "published a field report",
  "treasury.export": "exported the dues report",
  "meeting.update": "changed a meeting",
  "meeting.minutes": "recorded the minutes of a meeting",
  "meeting.create": "called a meeting",
  "gathering.create": "called a gathering",
  "meeting.cancel": "cancelled a meeting",
  "post.pin": "pinned a post by",
  "post.unpin": "unpinned a post by",
  "post.hide": "hid a post by",
  "post.unhide": "restored a post by",
  "post.flag": "flagged a post by",
  "post.unflag": "cleared a flag on a post by",
  "report.actioned": "acted on a report about",
  "report.dismissed": "dismissed a report about",
  "report.reopen": "reopened a report about",
};


/**
 * GET /lead/activity?before=<id>: what leaders in this area have done, for
 * accountability: appointments, removals, verifications, moderation. A
 * leader sees their own actions and those of every leader under them.
 */
export const GET = withLeader(async (request, _member, leader) => {
  const before = /^\d+$/.test(new URL(request.url).searchParams.get("before") || "") ? new URL(request.url).searchParams.get("before") : null;
  const a = areaOf(leader);
  const rows = await db()`
    select g.*, actor.data->>'name' as actor_name, target.data->>'name' as target_name,
      coalesce(al.level, (select x.level from leaders x where x.member_id = g.actor_id order by x.appointed_at desc limit 1)) as actor_level,
      coalesce(al.role, (select x.role from leaders x where x.member_id = g.actor_id order by x.appointed_at desc limit 1)) as actor_role
    from leader_log g
    left join members actor on actor.id = g.actor_id
    left join members target on target.id = g.target_id
    left join leaders al on al.member_id = g.actor_id and al.ended_at is null
    where (${before}::bigint is null or g.id < ${before}::bigint)
      and (g.actor_id = ${leader.member_id}
        or exists (select 1 from leaders s where s.member_id = g.actor_id
          and s.appointed_at <= g.at and (s.ended_at is null or s.ended_at >= g.at)
          and (${a.state}::text is null or s.state = ${a.state})
          and (${a.lga}::text is null or s.lga = ${a.lga})
          and (${a.wardCode}::text is null or s.ward_code = ${a.wardCode})
          and (${a.puCode}::text is null or s.pu_code = ${a.puCode})))
    order by g.id desc
    limit 41`;
  const page = rows.slice(0, 40);
  return reply({
    items: page.map((r) => {
      const d = r.detail ?? {};
      const extra = r.action === "leader.appoint" ? ` as ${d.level ? titleOf(d.level, d.role) : "a leader"}` : r.action === "members.export" && d.rows != null ? ` (${d.rows} rows)` : "";
      return {
        id: String(r.id),
        at: new Date(r.at).toISOString(),
        action: r.action,
        actor: r.actor_name || "The secretariat",
        actorTitle: r.actor_level ? titleOf(r.actor_level, r.actor_role) : null,
        text: `${WORDS[r.action] ?? r.action}${r.target_name && !["members.export", "treasury.export", "dispatch", "meeting.create", "gathering.create", "meeting.cancel", "meeting.update", "meeting.minutes"].includes(r.action) ? ` ${r.target_name}` : ""}${extra}`,
        reason: d.reason || d.note || null,
      };
    }),
    next: rows.length > 40 ? String(page[page.length - 1].id) : null,
  });
}, "activity");
