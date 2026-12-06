import { communitiesFor, fail, memberView, reply, withMember } from "@/lib/mobile-api";
import { movePlace } from "@/lib/profile";
import { db } from "@/lib/db";
import { areaLabel, leadershipOf, TITLES } from "@/lib/leaders";
import { overLimit, readJson } from "@/lib/submissions";

/**
 * POST /me/place: moving house. The new place must exist in INEC's register;
 * the member leaves their old communities and group chats and joins the new.
 */
export const POST = withMember(async (request, member) => {
  if (await overLimit(`move:${member.id}`, { limit: 5, windowMs: 24 * 60 * 60 * 1000 })) {
    return fail(429, "You've moved several times today. Please contact the Movement if something is wrong.");
  }
  const body = await readJson(request);
  if (!body) return fail(400, "We couldn't read that address.");
  // A State, LGA or Ward leader must live in the area they lead.
  const seat = await leadershipOf(member.id);
  if (seat && seat.level !== "super" && seat.level !== "national") {
    return fail(409, `You're the ${TITLES[seat.level]} for ${areaLabel(seat)}. Step down in the Leader console before you move.`, { code: "leader_seat" });
  }
  const moved = await movePlace(member, body);
  if (!moved.ok) return fail(422, "Please check the highlighted fields.", { errors: moved.errors });
  await db()`insert into audit_log (admin_id, action, target, detail)
    values (null, 'member.moved', ${member.reference}, ${JSON.stringify({ from: member.data?.wardCode ?? null, to: moved.member.data.wardCode })}::jsonb)`;
  const [row] = await db()`select * from members where id = ${member.id}`;
  return reply({ member: memberView(row), ...(await communitiesFor(row)) });
});
