import { db } from "@/lib/db";
import { reply, withMember } from "@/lib/mobile-api";

/**
 * GET /chats/people?q=: with a search, Valiants anywhere by name or
 * @username; without one, suggestions from the member's own LGA, ward-mates
 * first. Only names and places are shown; never phone numbers.
 */
export const GET = withMember(async (request, member) => {
  const d = member.data ?? {};
  const q = (new URL(request.url).searchParams.get("q") || "").trim().slice(0, 60);
  const handle = q.startsWith("@") ? q.slice(1).toLowerCase() : null;
  const searching = (handle ?? q).length >= 2;
  if (!searching && (!d.state || !d.lga)) return reply({ people: [] });
  const term = handle ?? q;
  const like = `%${term.replace(/[%_\\]/g, (ch) => "\\" + ch)}%`;
  const rows = await db()`
    select m.id, m.data->>'name' as name, m.data->>'ward' as ward, m.data->>'lga' as lga, m.status, m.photo_id, m.username,
      (m.data->>'wardCode' = ${d.wardCode ?? ""}) as same_ward
    from members m
    where m.id <> ${member.id}
      and m.status <> 'rejected'
      and (${searching}::boolean or (m.data->>'state' = ${d.state ?? ""} and m.data->>'lga' = ${d.lga ?? ""}))
      and (not ${searching}::boolean
        or (${handle}::text is not null and m.username like ${like})
        or (${handle}::text is null and (m.data->>'name' ilike ${like} or m.username ilike ${like})))
      and not exists (select 1 from chat_blocks b where (b.member_id = m.id and b.blocked_id = ${member.id}) or (b.member_id = ${member.id} and b.blocked_id = m.id))
    order by same_ward desc, m.data->>'name' asc
    limit 30`;
  return reply({
    people: rows.map((r) => ({
      id: String(r.id),
      name: r.name || "A Valiant",
      place: r.ward ? `${r.ward} Ward, ${r.lga}` : r.lga || "",
      verified: r.status === "verified",
      sameWard: r.same_ward,
      photo: r.photo_id ? `/api/mobile/v1/members/images/${r.photo_id}` : null,
      username: r.username || null,
    })),
  });
});
