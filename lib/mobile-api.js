/**
 * Shared pieces of the mobile app's API (/api/mobile/v1/*): the shape a member
 * is sent in, their four communities with live counts, and response helpers.
 */

import "server-only";
import { db } from "@/lib/db";
import { authenticate } from "@/lib/member-auth";
import { ninVerified } from "@/lib/nin-check";
import { categoryOf } from "@/lib/wallet";
import { leaderView, leadershipOf } from "@/lib/leaders";
import { placeCounts } from "@/lib/place-stats";

/** Where the app fetches a profile image (same as lib/profile.js, kept here to avoid an import cycle). */
const imageUrl = (id) => (id ? `/api/mobile/v1/members/images/${id}` : null);

export const API_VERSION = 1;

/** No proxy or device cache may keep a member's data. */
export function reply(body, status = 200) {
  const headers = { "Cache-Control": "private, no-store" };
  // Busy or down: phones wait a little (with their own jitter) instead of retrying at once.
  if (status === 503) headers["Retry-After"] = "20";
  return Response.json(body, { status, headers });
}

export const fail = (status, error, extra = {}) => reply({ error, ...extra }, status);

/**
 * Headers for every uploaded file we serve back (photos, voice notes,
 * documents). Uploads are checked, but these make sure that even a file that
 * slipped through can never run as a page on our domain: no sniffing, and a
 * sandbox with nothing allowed if a browser opens it directly.
 */
export const MEDIA_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};

/** Runs `handler(request, member)` for a signed-in member, or answers 401. */
export function withMember(handler) {
  return async (request, context) => {
    let member;
    try {
      member = await authenticate(request);
    } catch (error) {
      console.error("[mobile] auth failed:", error.message);
      return fail(503, "We can't reach the Movement's servers just now. Please try again.");
    }
    if (!member) return fail(401, "Please sign in again.", { code: "signed_out" });
    try {
      return await handler(request, member, context);
    } catch (error) {
      console.error("[mobile] request failed:", error.message);
      return fail(503, "We couldn't complete that request. Please try again shortly.");
    }
  };
}

/** 0803 ••• 4567 */
export function maskPhone(phone) {
  const local = phone.startsWith("+234") ? "0" + phone.slice(4) : phone;
  return local.length >= 8 ? `${local.slice(0, 4)} ••• ${local.slice(-4)}` : local;
}

/** The member as the app sees them. Never includes the NIN fingerprint. */
export function memberView(row) {
  const d = row.data ?? {};
  return {
    id: String(row.id),
    reference: row.reference,
    name: d.name || "",
    firstName: d.firstName || (d.name || "").split(" ")[0] || "",
    phone: row.phone,
    phoneMasked: maskPhone(row.phone),
    occupation: d.occupation || "",
    registration: d.registration || "details",
    ninLast4: d.ninLast4 || null,
    place: {
      state: d.state || "",
      lga: d.lga || "",
      ward: d.ward || "",
      wardCode: d.wardCode || "",
      pollingUnit: d.pollingUnit || "",
      pollingUnitCode: d.pollingUnitCode || "",
    },
    status: row.status || "pending",
    statusNote: row.status === "rejected" ? row.status_note || null : null,
    hasPassword: Boolean(row.password_hash),
    joinedAt: new Date(row.received_at).toISOString(),
    photo: imageUrl(row.photo_id),
    cover: imageUrl(row.cover_id),
    username: row.username || null,
    email: row.email || null,
    emailVerified: Boolean(row.email_verified_at),
    // Matched with NIMC, not just typed in.
    ninVerified: ninVerified(row),
    category: categoryOf(row),
  };
}

/**
 * The four communities a member belongs to, closest first, with how many
 * Valiants each holds and how many joined in the last seven days. One round trip.
 */
export async function communitiesFor(row) {
  const d = row.data ?? {};
  // Place sizes come from the stats the cron keeps (lib/place-stats.js), not a live count of a million rows.
  const lgaKey = d.state && d.lga ? `${d.state}|${d.lga}` : null;
  const [counts, [r]] = await Promise.all([
    placeCounts([["nation", ""], ["state", d.state || null], ["lga", lgaKey], ["ward", d.wardCode || null], ["pu", d.pollingUnitCode || null]]),
    db()`select count(*)::int as n from members where data->>'referredBy' = ${row.reference ?? "-"}`,
  ]);
  const at = (level, key) => counts[`${level}|${key}`] ?? { members: 0, new_week: 0 };
  const c = {
    state: at("state", d.state).members,
    lga: at("lga", lgaKey).members,
    ward: at("ward", d.wardCode).members,
    pu: at("pu", d.pollingUnitCode).members,
    ward_week: at("ward", d.wardCode).new_week,
    pu_week: at("pu", d.pollingUnitCode).new_week,
    nation: at("nation", "").members,
    recruited: r?.n ?? 0,
  };

  // Who leads each group, and whether this member leads anything themselves.
  const [leads, mine] = await Promise.all([
    db()`select l.level, l.place_key, m.id, m.data->>'name' as name, m.photo_id
      from leaders l join members m on m.id = l.member_id
      where l.ended_at is null and l.role = 'coordinator' and (
        (l.level = 'pu' and l.place_key = ${d.pollingUnitCode ?? "-"})
        or (l.level = 'ward' and l.place_key = ${d.wardCode ?? "-"})
        or (l.level = 'lga' and l.place_key = ${d.state && d.lga ? `${d.state}|${d.lga}` : "-"})
        or (l.level = 'state' and l.place_key = ${d.state ?? "-"}))`,
    leadershipOf(row.id),
  ]);
  const lead = (level) => {
    const r = leads.find((x) => x.level === level);
    return r ? { id: String(r.id), name: r.name || "A Valiant", photo: imageUrl(r.photo_id) } : null;
  };

  const list = [];
  if (d.pollingUnitCode) {
    list.push({ level: "pu", name: d.pollingUnit, code: d.pollingUnitCode, members: c.pu, newThisWeek: c.pu_week, coordinator: lead("pu") });
  }
  if (d.wardCode) list.push({ level: "ward", name: `${d.ward} Ward`, code: d.wardCode, members: c.ward, newThisWeek: c.ward_week, coordinator: lead("ward") });
  if (d.lga) list.push({ level: "lga", name: `${d.lga} LGA`, code: null, members: c.lga, newThisWeek: null, coordinator: lead("lga") });
  if (d.state) list.push({ level: "state", name: d.state === "Federal Capital Territory" ? "FCT" : `${d.state} State`, code: null, members: c.state, newThisWeek: null, coordinator: lead("state") });
  return { communities: list, nation: c.nation, recruited: c.recruited, leader: leaderView(mine) };
}
