/**
 * The Movement's leadership, following Nigeria's structure:
 *
 *   Super Admin and National Admin   the whole nation
 *     └─ State Coordinator           one state
 *          └─ LGA Coordinator        one LGA
 *               └─ Ward Captain      one ward
 *
 * Every leader is a member holding one active row in `leaders`. Each level
 * appoints the level directly below it, inside its own area: a National Admin
 * appoints State Coordinators, a State Coordinator appoints the LGA
 * Coordinators of that state, an LGA Coordinator appoints its Ward Captains.
 * A Super Admin may fill any seat, including National Admin. Anyone above a
 * seat (inside their area) may end that appointment, and a leader may step down.
 *
 * Jurisdiction is always worked out here, from the leader's own row, and never
 * from anything the phone sends.
 */

import "server-only";
import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { states } from "@/lib/geography";
import { stateTree } from "@/lib/geography-server";

export const LEVELS = ["super", "national", "state", "lga", "ward"];
const RANK = { super: 0, national: 1, state: 2, lga: 3, ward: 4 };

export const TITLES = {
  super: "Super Admin",
  national: "National Admin",
  state: "State Coordinator",
  lga: "LGA Coordinator",
  ward: "Ward Captain",
};
export const BADGES = { super: "SA", national: "NA", state: "SC", lga: "LC", ward: "WC" };

/** The seats each level may fill. */
export const APPOINTS = {
  super: ["super", "national", "state", "lga", "ward"],
  national: ["state"],
  state: ["lga"],
  lga: ["ward"],
  ward: [],
};

export const stateLabel = (s) => (s === "Federal Capital Territory" ? "FCT" : `${s} State`);

/** "All Nigeria", "Ekiti State", "Ado Ekiti LGA, Ekiti", "Ado 'A' Idofin Ward, Ado Ekiti". */
export function areaLabel({ level, state, lga, ward }) {
  if (level === "super" || level === "national") return "All Nigeria";
  if (level === "state") return stateLabel(state);
  if (level === "lga") return `${lga} LGA, ${state === "Federal Capital Territory" ? "FCT" : state}`;
  return `${ward} Ward, ${lga} LGA`;
}

/** The area a leader covers, as three filters (null = any). Used in every scoped query. */
export function areaOf(leader) {
  const national = leader.level === "super" || leader.level === "national";
  return {
    state: national ? null : leader.state,
    lga: leader.level === "lga" || leader.level === "ward" ? leader.lga : null,
    wardCode: leader.level === "ward" ? leader.ward_code ?? leader.wardCode : null,
  };
}

/** Whether a place ({ state, lga, wardCode }) lies inside an area. */
export function contains(area, place) {
  return (
    (area.state === null || area.state === place.state) &&
    (area.lga === null || area.lga === place.lga) &&
    (area.wardCode === null || area.wardCode === place.wardCode)
  );
}

/** Whether a member (a members row) lives inside an area. */
export const livesIn = (area, member) => {
  const d = member.data ?? {};
  return contains(area, { state: d.state || null, lga: d.lga || null, wardCode: d.wardCode || null });
};

/** Whether `actor` may end `target`'s appointment: someone above them, covering their seat. */
export function canManage(actor, target) {
  if (!actor || !target) return false;
  if (RANK[actor.level] >= RANK[target.level]) return false;
  if (target.level === "super") return false;
  return contains(areaOf(actor), { state: target.state, lga: target.lga, wardCode: target.ward_code ?? target.wardCode });
}

export const canAppoint = (actor, level) => Boolean(actor && APPOINTS[actor.level]?.includes(level));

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
  return {
    id: String(row.id),
    level: row.level,
    title: TITLES[row.level],
    badge: BADGES[row.level],
    place: { state: row.state || "", lga: row.lga || "", ward: row.ward || "", wardCode: row.ward_code || "" },
    area: areaLabel(row),
    appointedAt: new Date(row.appointed_at).toISOString(),
    appointedBy: row.appointed_by_name || (row.appointed_by_admin ? "The Movement's secretariat" : null),
    appoints: APPOINTS[row.level],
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
 * and its place key, or null if no such seat exists.
 */
export async function resolveSeat(level, { state, lga, wardCode } = {}) {
  if (level === "super" || level === "national") return { level, state: null, lga: null, ward: null, wardCode: null, placeKey: "NG" };
  const entry = states.find((s) => s.name === state);
  if (!entry) return null;
  if (level === "state") return { level, state: entry.name, lga: null, ward: null, wardCode: null, placeKey: entry.name };
  const tree = await stateTree(entry.name);
  const l = tree?.lgas.find((x) => x.name === lga);
  if (!l) return null;
  if (level === "lga") return { level, state: entry.name, lga: l.name, ward: null, wardCode: null, placeKey: `${entry.name}|${l.name}` };
  const w = l.wards.find((x) => x.code === wardCode);
  if (level !== "ward" || !w) return null;
  return { level, state: entry.name, lga: l.name, ward: w.name, wardCode: w.code, placeKey: w.code };
}

/** The seat a leader holds, as a place key. */
export function placeKeyOf(leader) {
  if (leader.level === "super" || leader.level === "national") return "NG";
  if (leader.level === "state") return leader.state;
  if (leader.level === "lga") return `${leader.state}|${leader.lga}`;
  return leader.ward_code;
}

/** Where a leader's field reports go: their whole area's feed. */
export function dispatchAudience(leader) {
  if (leader.level === "super" || leader.level === "national") return { scope: "nation", key: "" };
  if (leader.level === "state") return { scope: "state", key: leader.state };
  if (leader.level === "lga") return { scope: "lga", key: `${leader.state}|${leader.lga}` };
  return { scope: "ward", key: leader.ward_code };
}

/** The treasury a leader looks after. */
export function treasuryOf(leader) {
  if (leader.level === "super" || leader.level === "national") return { level: "national", key: "NG" };
  if (leader.level === "state") return { level: "state", key: leader.state };
  if (leader.level === "lga") return { level: "lga", key: `${leader.state}|${leader.lga}` };
  return { level: "ward", key: leader.ward_code };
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
    role: row.leader_level ? { level: row.leader_level, title: TITLES[row.leader_level] } : null,
    recruited: row.recruited ?? undefined,
  };
}

export const RANKS = RANK;

/**
 * The leaders over a member's place, closest first: their Ward Captain, LGA
 * Coordinator and State Coordinator (whichever seats are filled).
 */
export async function leadersOver(member) {
  const d = member.data ?? {};
  const rows = await db()`select member_id, level from leaders where ended_at is null and (
      (level = 'ward' and place_key = ${d.wardCode || "-"})
      or (level = 'lga' and place_key = ${d.state && d.lga ? `${d.state}|${d.lga}` : "-"})
      or (level = 'state' and place_key = ${d.state || "-"}))`;
  return ["ward", "lga", "state"].map((level) => rows.find((r) => r.level === level)).filter(Boolean);
}

/**
 * Tells a member's own leaders something happened in their area. `reach`
 * is how far up it goes: "nearest" (the closest seat that's filled), "local"
 * (Ward Captain and LGA Coordinator) or "all". Never breaks the request.
 */
export async function alertLeaders(member, { body, target = "lead", reach = "nearest", actor = null }) {
  try {
    const over = await leadersOver(member);
    const chosen = reach === "nearest" ? over.slice(0, 1) : reach === "local" ? over.filter((l) => l.level !== "state") : over;
    for (const l of chosen) {
      if (String(l.member_id) !== String(member.id)) await notify(l.member_id, { type: "lead", actor, body, target });
    }
  } catch (error) {
    console.error("[leaders] alert failed:", error.message);
  }
}
