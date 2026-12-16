import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaLabel, areaOf, badgeOf, canManage, ROLE_NAMES, seatTitle } from "@/lib/leaders";
import { reply } from "@/lib/mobile-api";

const imageUrl = (id) => (id ? `/api/mobile/v1/members/images/${id}` : null);

/**
 * GET /lead/leaders: every leader whose seat lies inside this leader's area,
 * highest first, with the Secretary and Finance Director serving beside them:
 * a State Coordinator sees everyone leading in the state, down to its polling
 * units; the National Coordinator sees everyone. With contact details, how long
 * they've served and how their area is doing.
 */
export const GET = withLeader(async (_request, _member, leader) => {
  const a = areaOf(leader);
  const rows = await db()`
    select l.*, m.data->>'name' as name, m.phone, m.photo_id, m.last_seen_at, ab.data->>'name' as appointed_by_name,
      -- One sub-select per level, so each runs on its own expression index.
      (case l.level
        when 'state' then (select count(*) from members x where x.data->>'state' = l.state)
        when 'lga' then (select count(*) from members x where x.data->>'state' = l.state and x.data->>'lga' = l.lga)
        when 'ward' then (select count(*) from members x where x.data->>'wardCode' = l.ward_code)
        when 'pu' then (select count(*) from members x where x.data->>'pollingUnitCode' = l.pu_code)
        else (select count(*) from members) end)::int as members
    from leaders l
    join members m on m.id = l.member_id
    left join members ab on ab.id = l.appointed_by
    where l.ended_at is null and l.member_id <> ${leader.member_id}
      and (${a.state}::text is null or l.state = ${a.state})
      and (${a.lga}::text is null or l.lga = ${a.lga})
      and (${a.wardCode}::text is null or l.ward_code = ${a.wardCode}) and (${a.puCode}::text is null or l.pu_code = ${a.puCode})
    order by case l.level when 'super' then 0 when 'national' then 1 when 'state' then 2 when 'lga' then 3 when 'ward' then 4 else 5 end,
      l.state, l.lga, l.ward, l.pu, case l.role when 'coordinator' then 0 when 'secretary' then 1 else 2 end
    limit 1000`;
  return reply({
    leaders: rows.map((r) => ({
      appointmentId: String(r.id),
      memberId: String(r.member_id),
      name: r.name || "A Valiant",
      phone: r.phone,
      photo: imageUrl(r.photo_id),
      level: r.level,
      role: r.role,
      roleName: r.level === "super" ? "Super Admin" : ROLE_NAMES[r.role],
      title: seatTitle(r),
      badge: badgeOf(r.level, r.role),
      area: areaLabel(r),
      members: r.members,
      since: new Date(r.appointed_at).toISOString(),
      appointedBy: r.appointed_by_name || null,
      lastSeenAt: r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null,
      canRemove: canManage(leader, r),
    })),
  });
});
