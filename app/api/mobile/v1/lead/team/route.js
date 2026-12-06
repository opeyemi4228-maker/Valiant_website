import { db, violatedConstraint } from "@/lib/db";
import { notify } from "@/lib/feed";
import { isId, withLeader } from "@/lib/lead-api";
import { areaLabel, areaOf, canAppoint, contains, leaderView, LEVELS, livesIn, logLeader, resolveSeat, TITLES } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { overLimit, readJson } from "@/lib/submissions";

/**
 * POST /lead/team { memberId, level, state?, lga?, wardCode? }: appoints a
 * member to a seat.
 *
 * The chain of command: a National Admin appoints State Coordinators, a State
 * Coordinator appoints LGA Coordinators in their state, an LGA Coordinator
 * appoints Ward Captains in their LGA. A Super Admin may fill any seat.
 * The appointee must be a verified member living in that seat's area and
 * holding no other seat; a State, LGA or Ward seat holds one person at a time.
 */
export const POST = withLeader(async (request, member, leader) => {
  if (await overLimit(`appoint:${member.id}`, { limit: 30, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "You've made many appointments this hour. Please wait a little.");
  }
  const body = await readJson(request);
  const level = LEVELS.includes(body?.level) ? body.level : null;
  if (!level || !isId(body?.memberId)) return fail(422, "Choose a seat and the member to appoint.");
  if (!canAppoint(leader, level)) {
    return fail(403, `As ${TITLES[leader.level]} you can't appoint ${TITLES[level]}s.`);
  }
  const seat = await resolveSeat(level, { state: body.state, lga: body.lga, wardCode: body.wardCode });
  if (!seat) return fail(404, "That seat couldn't be found on the map.");
  if (!contains(areaOf(leader), { state: seat.state ?? leader.state ?? null, lga: seat.lga ?? leader.lga ?? null, wardCode: seat.wardCode ?? leader.ward_code ?? null }) && seat.placeKey !== "NG") {
    return fail(403, "That seat is outside your jurisdiction.");
  }

  const [person] = await db()`select m.*, l.level as held from members m
    left join leaders l on l.member_id = m.id and l.ended_at is null where m.id = ${body.memberId}`;
  if (!person) return fail(404, "That member couldn't be found.");
  if (person.status !== "verified") return fail(422, "Only verified members can be appointed. Verify them first.");
  if (person.held) return fail(409, `${person.data?.name || "This member"} is already the ${TITLES[person.held]}. They must step down first.`);
  if (!livesIn({ state: seat.state, lga: seat.lga, wardCode: seat.wardCode }, person)) {
    return fail(422, `${person.data?.name || "This member"} doesn't live in ${areaLabel(seat)}. A leader must live in the area they lead.`);
  }

  let row;
  try {
    [row] = await db()`insert into leaders (member_id, level, state, lga, ward, ward_code, place_key, appointed_by)
      values (${person.id}, ${level}, ${seat.state}, ${seat.lga}, ${seat.ward}, ${seat.wardCode}, ${seat.placeKey}, ${member.id})
      returning *`;
  } catch (error) {
    const which = violatedConstraint(error);
    if (which === "leaders_one_per_seat") return fail(409, `${areaLabel(seat)} already has a ${TITLES[level]}. Remove them first.`);
    if (which === "leaders_one_seat_per_member") return fail(409, "That member already holds a seat.");
    throw error;
  }
  await logLeader(member.id, "leader.appoint", person.id, { level, place: seat.placeKey });
  await notify(person.id, {
    type: "system",
    actor: member,
    body: `You've been appointed ${TITLES[level]} for ${areaLabel(seat)}. Open the Leader console from your Me tab.`,
    target: "lead",
  });
  return reply({ appointment: leaderView({ ...row, appointed_by_name: member.data?.name }), member: { id: String(person.id), name: person.data?.name || "" } }, 201);
});
