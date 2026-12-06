import { causeScopes, causeView } from "@/lib/causes";
import { db } from "@/lib/db";
import { reply, withMember } from "@/lib/mobile-api";

/** GET /causes: open causes for this member, closest first, with what they've given to each. */
export const GET = withMember(async (_request, member) => {
  const { levels, keys } = causeScopes(member);
  const rows = await db()`
    select c.*, coalesce((select sum(amount_kobo) from cause_gifts g where g.cause_id = c.id and g.member_id = ${member.id}), 0) as given
    from causes c
    join unnest(${levels}::text[], ${keys}::text[]) as s(level, place_key) on c.level = s.level and c.place_key = s.place_key
    where c.active and (c.ends_at is null or c.ends_at > now())
    order by case c.level when 'ward' then 0 when 'lga' then 1 when 'state' then 2 else 3 end, c.created_at desc
    limit 20`;
  return reply({ causes: rows.map(causeView) });
});
