import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaOf, canAppoint, contains, LEVELS, placeKeyOf, resolveSeat, ROLES, rosterView, seatPlace } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";

/**
 * GET /lead/team/candidates?level=&role=&state=&lga=&wardCode=&puCode=&q=
 * Verified members who live in the seat's area and hold no seat: the people
 * this leader could appoint there. Most recently active first.
 */
export const GET = withLeader(async (request, _member, leader) => {
  const url = new URL(request.url);
  const level = LEVELS.includes(url.searchParams.get("level")) ? url.searchParams.get("level") : null;
  const role = ROLES.includes(url.searchParams.get("role")) ? url.searchParams.get("role") : "coordinator";
  if (!level || !canAppoint(leader, level, role)) return fail(403, "You can't appoint to that seat.");
  const seat = await resolveSeat(level, {
    state: url.searchParams.get("state"),
    lga: url.searchParams.get("lga"),
    wardCode: url.searchParams.get("wardCode"),
    puCode: url.searchParams.get("puCode"),
  });
  if (!seat) return fail(404, "That seat couldn't be found on the map.");
  const inside = level === leader.level && leader.level !== "super" ? seat.placeKey === placeKeyOf(leader) : contains(areaOf(leader), seatPlace(seat));
  if (!inside) return fail(403, "That seat is outside your jurisdiction.");
  const q = (url.searchParams.get("q") || "").trim().slice(0, 60).toLowerCase();
  const like = q ? `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%` : null;
  const digits = q.replace(/\D/g, "");
  const phoneLike = digits.length >= 4 ? `%${digits.replace(/^0/, "")}%` : null;

  const rows = await db()`
    select m.*,
      (select count(*) from members r where r.data->>'referredBy' = m.reference)::int as recruited
    from members m
    where m.status = 'verified'
      and not exists (select 1 from leaders l where l.member_id = m.id and l.ended_at is null)
      and (${seat.state}::text is null or m.data->>'state' = ${seat.state})
      and (${seat.lga}::text is null or m.data->>'lga' = ${seat.lga})
      and (${seat.wardCode}::text is null or m.data->>'wardCode' = ${seat.wardCode})
      and (${seat.puCode}::text is null or m.data->>'pollingUnitCode' = ${seat.puCode})
      and (${like}::text is null
        or lower(m.data->>'name') like ${like}
        or lower(coalesce(m.reference, '')) like ${like}
        or lower(coalesce(m.username, '')) like ${like}
        or (${phoneLike}::text is not null and m.phone like ${phoneLike}))
    order by m.last_seen_at desc nulls last, m.received_at
    limit 25`;
  return reply({ candidates: rows.map(rosterView) });
}, "appoint");
