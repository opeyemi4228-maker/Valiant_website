import { db, violatedConstraint } from "@/lib/db";
import { notify } from "@/lib/feed";
import { isId, withLeader } from "@/lib/lead-api";
import { areaLabel, areaOf, canAppoint, contains, leaderView, LEVELS, livesIn, logLeader, placeKeyOf, resolveSeat, ROLES, seatPlace, seatTitle, titleOf } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { overLimit, readJson } from "@/lib/submissions";

/**
 * POST /lead/team { memberId, level, role, state?, lga?, wardCode?, puCode? }:
 * appoints a member to a seat.
 *
 * Only Coordinators appoint: their own Secretary and Finance Director, and any
 * seat below them inside their area (the National Coordinator anyone in
 * Nigeria, a State Coordinator anyone in the state down to its polling units).
 * A Super Admin may fill any seat. The appointee must be a verified member
 * living in that seat's area and holding no other seat; each seat holds one
 * person at a time.
 */
export const POST = withLeader(async (request, member, leader) => {
  if (await overLimit(`appoint:${member.id}`, { limit: 30, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "You've made many appointments this hour. Please wait a little.");
  }
  const body = await readJson(request);
  const level = LEVELS.includes(body?.level) ? body.level : null;
  const role = body?.role === undefined ? "coordinator" : ROLES.includes(body?.role) ? body.role : null;
  if (!level || !role || !isId(body?.memberId)) return fail(422, "Choose a seat and the member to appoint.");
  if (!canAppoint(leader, level, role)) {
    return fail(403, `As ${seatTitle(leader)} you can't appoint a ${titleOf(level, role)}.`);
  }
  const seat = await resolveSeat(level, { state: body.state, lga: body.lga, wardCode: body.wardCode, puCode: body.puCode });
  if (!seat) return fail(404, "That seat couldn't be found on the map.");
  // Inside the appointer's area; at their own level, their own seat's place.
  const inside = level === leader.level && leader.level !== "super" ? seat.placeKey === placeKeyOf(leader) : contains(areaOf(leader), seatPlace(seat));
  if (!inside) return fail(403, "That seat is outside your jurisdiction.");

  const [person] = await db()`select m.*, l.level as held, l.role as held_role from members m
    left join leaders l on l.member_id = m.id and l.ended_at is null where m.id = ${body.memberId}`;
  if (!person) return fail(404, "That member couldn't be found.");
  if (person.status !== "verified") return fail(422, "Only verified members can be appointed. Verify them first.");
  if (person.held) return fail(409, `${person.data?.name || "This member"} is already the ${titleOf(person.held, person.held_role)}. They must step down first.`);
  if (!livesIn(seatPlace(seat), person)) {
    return fail(422, `${person.data?.name || "This member"} doesn't live in ${areaLabel(seat)}. A leader must live in the area they lead.`);
  }

  const title = titleOf(level, role);
  let row;
  try {
    [row] = await db()`insert into leaders (member_id, level, role, state, lga, ward, ward_code, pu, pu_code, place_key, appointed_by)
      values (${person.id}, ${level}, ${role}, ${seat.state}, ${seat.lga}, ${seat.ward}, ${seat.wardCode}, ${seat.pu}, ${seat.puCode}, ${seat.placeKey}, ${member.id})
      returning *`;
  } catch (error) {
    const which = violatedConstraint(error);
    if (which === "leaders_one_per_role_seat") return fail(409, `${areaLabel(seat)} already has a ${title}. Remove them first.`);
    if (which === "leaders_one_seat_per_member") return fail(409, "That member already holds a seat.");
    throw error;
  }
  await logLeader(member.id, "leader.appoint", person.id, { level, role, place: seat.placeKey });
  await notify(person.id, {
    type: "system",
    actor: member,
    body: `You've been appointed ${title} for ${areaLabel(seat)}. Open the Leader console from your Me tab.`,
    target: "lead",
  });
  return reply({ appointment: leaderView({ ...row, appointed_by_name: member.data?.name }), member: { id: String(person.id), name: person.data?.name || "" } }, 201);
}, "appoint");
