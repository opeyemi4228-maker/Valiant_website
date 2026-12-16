import { db } from "@/lib/db";
import { mediaBase, postView } from "@/lib/feed";
import { withLeader } from "@/lib/lead-api";
import { areaOf, leaderView, treasuryOf } from "@/lib/leaders";
import { reply } from "@/lib/mobile-api";
import { naira } from "@/lib/wallet";

/**
 * GET /lead: the Leader console's overview: the leader's own area at a
 * glance, what needs their attention, and the latest field reports there.
 */
export const GET = withLeader(async (request, _member, leader) => {
  const a = areaOf(leader);
  const t = treasuryOf(leader);
  const [[stats], growth, [attention], [treasury], dispatches, [team]] = await Promise.all([
    db()`select count(*)::int as total,
        count(*) filter (where status = 'verified')::int as verified,
        count(*) filter (where status = 'pending')::int as pending,
        count(*) filter (where status = 'rejected')::int as rejected,
        count(*) filter (where received_at >= date_trunc('month', now()))::int as month,
        count(*) filter (where received_at > now() - interval '7 days')::int as week,
        count(*) filter (where last_seen_at > now() - interval '30 days')::int as active
      from members m
      where (${a.state}::text is null or m.data->>'state' = ${a.state})
        and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
        and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})`,
    db()`select to_char((received_at at time zone 'Africa/Lagos')::date, 'YYYY-MM-DD') as day, count(*)::int as n
      from members m
      where received_at > now() - interval '14 days'
        and (${a.state}::text is null or m.data->>'state' = ${a.state})
        and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
        and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
      group by 1 order by 1`,
    db()`select
        (select count(*) from member_reports r join members m on m.id = r.reported_id
          where r.status = 'open'
            and (${a.state}::text is null or m.data->>'state' = ${a.state})
            and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
            and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode}))::int as reports,
        (select count(*) from posts p join members m on m.id = p.author_id
          where p.flagged_at is not null and p.hidden_at is null
            and (${a.state}::text is null or (p.scope <> 'nation' and m.data->>'state' = ${a.state}))
            and (${a.lga}::text is null or (p.scope in ('lga', 'ward') and m.data->>'lga' = ${a.lga}))
            and (${a.wardCode}::text is null or (p.scope = 'ward' and p.scope_key = ${a.wardCode})) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode}))::int as flagged,
        (select count(*) from meetings mt
          where mt.cancelled_at is null and mt.starts_at + make_interval(mins => mt.minutes) > now()
            and ((mt.state is null or mt.state = ${leader.state}) and (mt.lga is null or mt.lga = ${leader.lga}) and (mt.ward_code is null or mt.ward_code = ${leader.ward_code}) and (mt.pu_code is null or mt.pu_code = ${leader.pu_code})
              or (${a.state}::text is null or mt.state = ${a.state}) and (${a.lga}::text is null or mt.lga = ${a.lga}) and (${a.wardCode}::text is null or mt.ward_code = ${a.wardCode}) and (${a.puCode}::text is null or mt.pu_code = ${a.puCode})))::int as meetings`,
    t ? db()`select balance_kobo from treasuries where level = ${t.level} and place_key = ${t.key}` : Promise.resolve([null]),
    db()`select p.*, m.data->>'name' as author_name, m.data->>'ward' as author_ward, m.data->>'lga' as author_lga,
        m.data->>'state' as author_state, m.status as author_status, m.photo_id as author_photo,
        coalesce((select json_agg(json_build_object('id', pm.id, 'width', pm.width, 'height', pm.height) order by pm.position)
          from post_media pm where pm.post_id = p.id), '[]'::json) as media
      from posts p join members m on m.id = p.author_id
      where p.dispatch is not null and p.hidden_at is null
        and (${a.state}::text is null or (p.scope <> 'nation' and m.data->>'state' = ${a.state}))
        and (${a.lga}::text is null or (p.scope in ('lga', 'ward') and m.data->>'lga' = ${a.lga}))
        and (${a.wardCode}::text is null or (p.scope = 'ward' and p.scope_key = ${a.wardCode})) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
      order by p.created_at desc limit 5`,
    db()`select count(*)::int as leaders from leaders l
      where l.ended_at is null and l.level <> 'super'
        and (${a.state}::text is null or l.state = ${a.state})
        and (${a.lga}::text is null or l.lga = ${a.lga})
        and (${a.wardCode}::text is null or l.ward_code = ${a.wardCode}) and (${a.puCode}::text is null or l.pu_code = ${a.puCode})
        and l.member_id <> ${leader.member_id}`,
  ]);

  // Fourteen days, gaps filled with zero, oldest first.
  const byDay = new Map(growth.map((g) => [g.day, g.n]));
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() - i * 86_400_000));
    days.push({ day, joined: byDay.get(day) ?? 0 });
  }

  const base = mediaBase(request);
  return reply({
    leader: leaderView(leader),
    stats: { ...stats, leaders: team.leaders },
    growth: days,
    attention,
    // A polling unit holds no treasury.
    treasury: t ? { balance: naira(treasury?.balance_kobo ?? 0), level: t.level } : null,
    dispatches: dispatches.map((r) => postView(r, leader.member_id, base)),
  });
});
