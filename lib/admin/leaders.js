/**
 * Leadership from the website's admin dashboard. The secretariat (Super
 * admins on the website) makes the first appointments: Super Admins, the
 * National Coordinator, and State Coordinators while a state has none.
 * Everyone else (each Coordinator's Secretary and Finance Director, and every
 * seat below) is appointed in the app, down the chain. Same rules as the app: the
 * member must be verified (or verified here), live in the seat's area, and
 * hold no other seat.
 */

import "server-only";
import { db, violatedConstraint } from "@/lib/db";
import { notify } from "@/lib/feed";
import { areaLabel, livesIn, logLeader, resolveSeat, seatTitle, TITLES } from "@/lib/leaders";
import { normalisePhone } from "@/lib/submissions";

export const STAFF_LEVELS = ["super", "national", "state"];

export async function listLeadership() {
  const [seats, counts] = await Promise.all([
    db()`select l.id, l.level, l.role, l.state, l.lga, l.ward, l.appointed_at, m.id as member_id, m.reference, m.phone, m.data->>'name' as name,
        coalesce(ab.data->>'name', ad.name) as appointed_by
      from leaders l join members m on m.id = l.member_id
      left join members ab on ab.id = l.appointed_by
      left join admins ad on ad.id = l.appointed_by_admin
      where l.ended_at is null and l.level in ('super', 'national', 'state')
      order by case l.level when 'super' then 0 when 'national' then 1 else 2 end, l.state nulls first,
        case l.role when 'coordinator' then 0 when 'secretary' then 1 else 2 end, l.appointed_at`,
    db()`select level, count(*)::int as n from leaders where ended_at is null group by level`,
  ]);
  const by = Object.fromEntries(counts.map((c) => [c.level, c.n]));
  return {
    seats: seats.map((s) => ({
      id: Number(s.id),
      level: s.level,
      role: s.role,
      title: seatTitle(s),
      area: areaLabel(s),
      name: s.name || s.reference,
      reference: s.reference,
      phone: s.phone,
      appointedBy: s.appointed_by || "Command line",
      since: new Date(s.appointed_at).toISOString(),
    })),
    counts: { super: by.super ?? 0, national: by.national ?? 0, state: by.state ?? 0, lga: by.lga ?? 0, ward: by.ward ?? 0, pu: by.pu ?? 0 },
  };
}

/** Finds a member by phone, email or VM- reference. */
export async function findMember(query) {
  const q = String(query ?? "").trim().slice(0, 254);
  if (!q) return null;
  const phone = normalisePhone(q);
  const [row] = await db()`select * from members
    where (${phone}::text is not null and phone = ${phone})
       or lower(coalesce(email, '')) = ${q.toLowerCase()}
       or upper(coalesce(reference, '')) = ${q.toUpperCase()}
    limit 1`;
  return row ?? null;
}

export async function staffAppoint(admin, { who, level, state, verify }) {
  if (!STAFF_LEVELS.includes(level)) return { error: "Choose Super Admin, National Coordinator or State Coordinator." };
  const person = await findMember(who);
  if (!person) return { error: "No member has that phone number, email or VM- number. They must register first." };
  const seat = await resolveSeat(level, { state });
  if (!seat) return { error: "Choose the state." };
  const name = person.data?.name || person.reference;
  if (level === "state" && !livesIn({ state: seat.state, lga: null, wardCode: null }, person)) {
    return { error: `${name} lives in ${person.data?.state || "another state"}. A State Coordinator must live in the state they lead.` };
  }
  if (person.status !== "verified") {
    if (!verify) return { error: `${name} isn't verified yet. Tick “Verify them now” to verify and appoint them together.` };
    await db()`update members set status = 'verified', status_note = null, reviewed_by = ${admin.id}, reviewed_at = now() where id = ${person.id}`;
  }
  try {
    await db()`insert into leaders (member_id, level, role, state, place_key, appointed_by_admin)
      values (${person.id}, ${level}, 'coordinator', ${seat.state}, ${seat.placeKey}, ${admin.id})`;
  } catch (error) {
    const which = violatedConstraint(error);
    if (which === "leaders_one_per_role_seat") return { error: `${areaLabel(seat)} already has a ${TITLES[level]}. End that appointment first.` };
    if (which === "leaders_one_seat_per_member") return { error: `${name} already holds a seat. End it first.` };
    throw error;
  }
  await logLeader(null, "leader.appoint", person.id, { level, role: "coordinator", place: seat.placeKey, via: "admin", admin: admin.id });
  await notify(person.id, { type: "system", body: `You've been appointed ${TITLES[level]} for ${areaLabel(seat)}. Open the Leader console from your Me tab.`, target: "lead" });
  return { ok: true, message: `${name} is now ${TITLES[level]}${level === "state" ? ` for ${seat.state}` : ""}.` };
}

export async function staffEnd(admin, id, reason = "") {
  const [row] = await db()`update leaders set ended_at = now(), end_reason = ${reason || "Ended by the secretariat"}
    where id = ${id} and ended_at is null returning member_id, level, role, state, lga, ward, pu`;
  if (!row) return { error: "That appointment has already ended." };
  await logLeader(null, "leader.remove", row.member_id, { level: row.level, role: row.role, via: "admin", admin: admin.id, reason: reason || null });
  await notify(row.member_id, { type: "system", body: `Your appointment as ${seatTitle(row)} for ${areaLabel(row)} has ended. Thank you for your service.`, target: "me" });
  return { ok: true };
}
