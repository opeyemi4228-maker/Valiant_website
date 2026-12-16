/**
 * The Movement's leadership, following Nigeria's structure. Five levels, and
 * three seats at each (one person per seat):
 *
 *   National          the whole nation
 *     └─ State        one state
 *         └─ LGA      one local government area
 *             └─ Ward
 *                 └─ Polling Unit
 *
 *   Coordinator       leads the area: everything, and the only seat that
 *                     appoints, removes and moderates
 *   Secretary         the register: verifying members, calling meetings,
 *                     minutes and attendance, announcements
 *   Finance Director  the money: the treasury, dues collected, money reports
 *
 * A Coordinator appoints their own Secretary and Finance Director and every
 * seat below them inside their area: the National Coordinator appoints anyone
 * in Nigeria, a State Coordinator anyone in that state, down to its polling
 * units. A Super Admin (the secretariat's own seat) may fill any seat. Whoever
 * may appoint a seat may also end it, and a leader may step down.
 *
 * Every leader is a member holding one active row in `leaders`. Jurisdiction
 * and permissions are always worked out here, from the leader's own row, and
 * never from anything the phone sends.
 */

import "server-only";
import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { states } from "@/lib/geography";
import { stateTree, wardUnits } from "@/lib/geography-server";

export const LEVELS = ["super", "national", "state", "lga", "ward", "pu"];
export const ROLES = ["coordinator", "secretary", "finance"];
const RANK = { super: 0, national: 1, state: 2, lga: 3, ward: 4, pu: 5 };
export const RANKS = RANK;

const LEVEL_NAMES = { national: "National", state: "State", lga: "LGA", ward: "Ward", pu: "Polling Unit" };
export const ROLE_NAMES = { coordinator: "Coordinator", secretary: "Secretary", finance: "Finance Director" };
const LEVEL_LETTERS = { national: "N", state: "S", lga: "L", ward: "W", pu: "P" };
const ROLE_LETTERS = { coordinator: "C", secretary: "S", finance: "F" };

const roleOf = (row) => (ROLES.includes(row?.role) ? row.role : "coordinator");

/** "State Secretary", "Polling Unit Finance Director", "Super Admin". */
export function titleOf(level, role = "coordinator") {
  if (level === "super") return "Super Admin";
  return `${LEVEL_NAMES[level] ?? ""} ${ROLE_NAMES[role] ?? ROLE_NAMES.coordinator}`.trim();
}
/** A seat row's title. */
export const seatTitle = (row) => titleOf(row.level, roleOf(row));
/** Each level's Coordinator title (for places that name a level's leader). */
export const TITLES = Object.fromEntries(LEVELS.map((l) => [l, titleOf(l)]));
export const badgeOf = (level, role = "coordinator") => (level === "super" ? "SA" : `${LEVEL_LETTERS[level]}${ROLE_LETTERS[role] ?? "C"}`);
export const BADGES = Object.fromEntries(LEVELS.map((l) => [l, badgeOf(l)]));

/**
 * What each seat does in the console. A Super Admin may do everything.
 *   appoint     fill and end seats            moderate   posts, reports
 *   members     the member register           verify     approve members
 *   export      download the register         meetings   call and run meetings
 *   dispatch    announcements to the area     treasury   the area's money
 *   activity    the leadership log            areas      the area's places compared
 */
export const PERMISSIONS = {
  coordinator: ["appoint", "moderate", "members", "verify", "export", "meetings", "dispatch", "treasury", "activity", "areas", "leaderboard"],
  secretary: ["members", "verify", "export", "meetings", "dispatch", "activity", "areas", "leaderboard"],
  finance: ["treasury", "areas", "leaderboard"],
};
export const permissionsOf = (leader) => (leader?.level === "super" ? PERMISSIONS.coordinator : PERMISSIONS[roleOf(leader)]);
export const can = (leader, perm) => Boolean(leader && permissionsOf(leader).includes(perm));

/**
 * The seats a leader may fill: their own Secretary and Finance Director, and
 * every seat at the levels below (inside their area). Empty for anyone but a
 * Coordinator or Super Admin.
 */
export function seatsFor(leader) {
  if (!leader || !can(leader, "appoint")) return [];
  if (leader.level === "super") return LEVELS.map((level) => ({ level, roles: level === "super" ? ["coordinator"] : ROLES }));
  return LEVELS.filter((l) => RANK[l] >= RANK[leader.level]).map((level) => ({
    level,
    roles: level === leader.level ? ["secretary", "finance"] : ROLES,
  }));
}
export const canAppoint = (actor, level, role = "coordinator") => seatsFor(actor).some((s) => s.level === level && s.roles.includes(role));

export const stateLabel = (s) => (s === "Federal Capital Territory" ? "FCT" : `${s} State`);

/** "All Nigeria", "Ekiti State", "Ado Ekiti LGA, Ekiti", "Ado 'A' Idofin Ward, Ado Ekiti LGA", "Oke Ila (PU), Ado 'A' Idofin Ward". */
export function areaLabel({ level, state, lga, ward, pu }) {
  if (level === "super" || level === "national") return "All Nigeria";
  if (level === "state") return stateLabel(state);
  if (level === "lga") return `${lga} LGA, ${state === "Federal Capital Territory" ? "FCT" : state}`;
  if (level === "pu") return `${pu || "Polling unit"}, ${ward} Ward`;
  return `${ward} Ward, ${lga} LGA`;
}

/** The area a leader covers, as four filters (null = any). Used in every scoped query. */
export function areaOf(leader) {
  const rank = RANK[leader.level] ?? 1;
  return {
    state: rank >= RANK.state ? leader.state ?? null : null,
    lga: rank >= RANK.lga ? leader.lga ?? null : null,
    wardCode: rank >= RANK.ward ? leader.ward_code ?? leader.wardCode ?? null : null,
    puCode: rank >= RANK.pu ? leader.pu_code ?? leader.puCode ?? null : null,
  };
}

/** Where a seat is, as a place. */
export const seatPlace = (seat) => ({
  state: seat.state ?? null,
  lga: seat.lga ?? null,
  wardCode: seat.ward_code ?? seat.wardCode ?? null,
  puCode: seat.pu_code ?? seat.puCode ?? null,
});

/** Whether a place ({ state, lga, wardCode, puCode }) lies inside an area. */
export function contains(area, place) {
  return (
    (!area.state || area.state === place.state) &&
    (!area.lga || area.lga === place.lga) &&
    (!area.wardCode || area.wardCode === place.wardCode) &&
    (!area.puCode || area.puCode === place.puCode)
  );
}

/** Whether a member (a members row) lives inside an area. */
export const livesIn = (area, member) => {
  const d = member.data ?? {};
  return contains(area, { state: d.state || null, lga: d.lga || null, wardCode: d.wardCode || null, puCode: d.pollingUnitCode || null });
};

/** The seat a leader holds, as a place key. */
export function placeKeyOf(leader) {
  if (leader.level === "super" || leader.level === "national") return "NG";
  if (leader.level === "state") return leader.state;
  if (leader.level === "lga") return `${leader.state}|${leader.lga}`;
  if (leader.level === "pu") return leader.pu_code ?? leader.puCode;
  return leader.ward_code ?? leader.wardCode;
}

/** Whether `actor` may end `target`'s appointment: whoever could have appointed that seat. */
export function canManage(actor, target) {
  if (!actor || !target || target.level === "super") return false;
  if (!canAppoint(actor, target.level, roleOf(target))) return false;
  if (target.level === actor.level && actor.level !== "super") return placeKeyOf(target) === placeKeyOf(actor);
  return contains(areaOf(actor), seatPlace(target));
}

/** The active appointment of a member, with who appointed them, or null. */
export async function leadershipOf(memberId) {
  const [row] = await db()`
    select l.*, a.data->>'name' as appointed_by_name
    from leaders l left join members a on a.id = l.appointed_by
    where l.member_id = ${memberId} and l.ended_at is null`;
  return row ?? null;
}

/** A leader's appointment as the app sees it. */
export function leaderView(row) {
  if (!row) return null;
  const role = roleOf(row);
  const seats = seatsFor(row);
  return {
    id: String(row.id),
    level: row.level,
    role,
    roleName: row.level === "super" ? "Super Admin" : ROLE_NAMES[role],
    title: titleOf(row.level, role),
    badge: badgeOf(row.level, role),
    place: {
      state: row.state || "",
      lga: row.lga || "",
      ward: row.ward || "",
      wardCode: row.ward_code || "",
      pollingUnit: row.pu || "",
      pollingUnitCode: row.pu_code || "",
    },
    area: areaLabel(row),
    appointedAt: new Date(row.appointed_at).toISOString(),
    appointedBy: row.appointed_by_name || (row.appointed_by_admin ? "The Movement's secretariat" : null),
    // The levels this leader appoints to, and the seats at each.
    appoints: seats.map((s) => s.level),
    seats,
    can: permissionsOf(row),
  };
}

/** Writes who did what to the leadership log. Never breaks the request. */
export async function logLeader(actorId, action, targetId = null, detail = {}) {
  try {
    await db()`insert into leader_log (actor_id, action, target_id, detail)
      values (${actorId}, ${action}, ${targetId}, ${JSON.stringify(detail)}::jsonb)`;
  } catch (error) {
    console.error("[leaders] could not log", action, error.message);
  }
}

/**
 * Checks a seat against INEC's register and returns it with canonical names
 * and its place key, or null if no such place exists.
 */
export async function resolveSeat(level, { state, lga, wardCode, puCode } = {}) {
  const none = { state: null, lga: null, ward: null, wardCode: null, pu: null, puCode: null };
  if (level === "super" || level === "national") return { level, ...none, placeKey: "NG" };
  const entry = states.find((s) => s.name === state);
  if (!entry) return null;
  if (level === "state") return { level, ...none, state: entry.name, placeKey: entry.name };
  const tree = await stateTree(entry.name);
  const l = tree?.lgas.find((x) => x.name === lga);
  if (!l) return null;
  if (level === "lga") return { level, ...none, state: entry.name, lga: l.name, placeKey: `${entry.name}|${l.name}` };
  const w = l.wards.find((x) => x.code === wardCode);
  if (!w) return null;
  const ward = { level, ...none, state: entry.name, lga: l.name, ward: w.name, wardCode: w.code };
  if (level === "ward") return { ...ward, placeKey: w.code };
  if (level !== "pu") return null;
  const units = await wardUnits(w.code);
  const number = String(puCode ?? "").startsWith(`${w.code}-`) ? String(puCode).slice(w.code.length + 1) : null;
  const unit = number && units.find(([n]) => n === number);
  if (!unit) return null;
  const repeats = units.filter(([, name]) => name === unit[1]).length > 1;
  const code = `${w.code}-${unit[0]}`;
  return { ...ward, pu: repeats ? `${unit[1]} (unit ${unit[0]})` : unit[1], puCode: code, placeKey: code };
}

/**
 * Where a leader's announcements go: their whole area's feed. The feed's
 * narrowest audience is a ward, so a polling unit's leaders reach their ward.
 */
export function dispatchAudience(leader) {
  if (leader.level === "super" || leader.level === "national") return { scope: "nation", key: "" };
  if (leader.level === "state") return { scope: "state", key: leader.state };
  if (leader.level === "lga") return { scope: "lga", key: `${leader.state}|${leader.lga}` };
  return { scope: "ward", key: leader.ward_code };
}

/**
 * The treasury a leader looks after. Polling units hold no treasury of their
 * own (their members' dues are shared from the ward up), so theirs is null.
 */
export function treasuryOf(leader) {
  if (leader.level === "super" || leader.level === "national") return { level: "national", key: "NG" };
  if (leader.level === "state") return { level: "state", key: leader.state };
  if (leader.level === "lga") return { level: "lga", key: `${leader.state}|${leader.lga}` };
  if (leader.level === "ward") return { level: "ward", key: leader.ward_code };
  return null;
}

const imageUrl = (id) => (id ? `/api/mobile/v1/members/images/${id}` : null);

/** A member as a leader sees them in the console (contact details included, never the NIN). */
export function rosterView(row) {
  const d = row.data ?? {};
  return {
    id: String(row.id),
    reference: row.reference,
    name: d.name || "",
    phone: row.phone,
    email: row.email || null,
    username: row.username || null,
    photo: imageUrl(row.photo_id),
    occupation: d.occupation || "",
    place: {
      state: d.state || "",
      lga: d.lga || "",
      ward: d.ward || "",
      wardCode: d.wardCode || "",
      pollingUnit: d.pollingUnit || "",
      pollingUnitCode: d.pollingUnitCode || "",
    },
    status: row.status || "pending",
    statusNote: row.status_note || null,
    category: d.category || "regular",
    joinedAt: new Date(row.received_at).toISOString(),
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
    role: row.leader_level ? { level: row.leader_level, role: roleOf({ role: row.leader_role }), title: titleOf(row.leader_level, roleOf({ role: row.leader_role })) } : null,
    recruited: row.recruited ?? undefined,
  };
}

/**
 * The leaders over a member's place, closest first: every seat filled at
 * their polling unit, ward, LGA and state.
 */
export async function leadersOver(member) {
  const d = member.data ?? {};
  const rows = await db()`select member_id, level, role from leaders where ended_at is null and (
      (level = 'pu' and place_key = ${d.pollingUnitCode || "-"})
      or (level = 'ward' and place_key = ${d.wardCode || "-"})
      or (level = 'lga' and place_key = ${d.state && d.lga ? `${d.state}|${d.lga}` : "-"})
      or (level = 'state' and place_key = ${d.state || "-"}))`;
  return rows.sort((a, b) => RANK[b.level] - RANK[a.level] || ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
}

/**
 * Tells a member's own leaders something happened in their area: the seats
 * whose job it is (`job`, a permission: "verify" for new members, "moderate"
 * for reports). `reach` is how far up it goes: "nearest" (the closest level
 * with such a seat filled), "local" (up to the LGA) or "all". Never breaks the
 * request.
 */
export async function alertLeaders(member, { body, target = "lead", reach = "nearest", job = "moderate", actor = null }) {
  try {
    const over = (await leadersOver(member)).filter((l) => can(l, job));
    const nearest = over[0]?.level;
    const chosen = reach === "nearest" ? over.filter((l) => l.level === nearest) : reach === "local" ? over.filter((l) => l.level !== "state") : over;
    for (const l of chosen) {
      if (String(l.member_id) !== String(member.id)) await notify(l.member_id, { type: "lead", actor, body, target });
    }
  } catch (error) {
    console.error("[leaders] alert failed:", error.message);
  }
}
