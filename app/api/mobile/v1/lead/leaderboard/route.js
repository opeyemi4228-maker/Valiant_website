import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaOf } from "@/lib/leaders";
import { reply } from "@/lib/mobile-api";

const imageUrl = (id) => (id ? `/api/mobile/v1/members/images/${id}` : null);

/** GET /lead/leaderboard: who has brought the most Valiants in, among members of the leader's area. */
export const GET = withLeader(async (request, _member, leader) => {
  const a = areaOf(leader);
  // "month": recruits who joined this month; anything else: all time.
  const month = new URL(request.url).searchParams.get("period") === "month";
  const rows = await db()`
    select m.id, m.data->>'name' as name, m.photo_id, m.data->>'ward' as ward, m.data->>'lga' as lga, m.data->>'state' as state,
      count(r.id)::int as recruited,
      count(r.id) filter (where r.status = 'verified')::int as verified,
      count(r.id) filter (where r.received_at >= date_trunc('month', now()))::int as month
    from members m join members r on r.data->>'referredBy' = m.reference
    where (${a.state}::text is null or m.data->>'state' = ${a.state})
      and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
      and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
      and (${month}::boolean = false or r.received_at >= date_trunc('month', now()))
    group by m.id
    order by recruited desc, verified desc, m.id
    limit 25`;
  const [totals] = await db()`
    select count(r.id)::int as referrals, count(distinct m.id)::int as recruiters
    from members m join members r on r.data->>'referredBy' = m.reference
    where (${a.state}::text is null or m.data->>'state' = ${a.state})
      and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
      and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
      and (${month}::boolean = false or r.received_at >= date_trunc('month', now()))`;
  return reply({
    period: month ? "month" : "all",
    totals,
    leaders: rows.map((r, i) => ({
      rank: i + 1,
      id: String(r.id),
      name: r.name || "A Valiant",
      photo: imageUrl(r.photo_id),
      place: [r.ward && `${r.ward} Ward`, r.lga, r.state].filter(Boolean).join(", "),
      recruited: r.recruited,
      verified: r.verified,
      month: r.month,
    })),
  });
}, "leaderboard");
