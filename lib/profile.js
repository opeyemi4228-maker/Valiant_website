/**
 * A member's own profile: their photo and cover, @username, the details they
 * may edit, and moving house (which moves their communities and group chats).
 */

import "server-only";
import { db } from "@/lib/db";
import { ensureCommunityThreads } from "@/lib/chat";
import { readImage } from "@/lib/feed";
import { resolvePlace } from "@/lib/geography-server";
import { text } from "@/lib/submissions";

/** Where the app fetches a profile image. Relative, so it works on any host; signed-in members only. */
export const imageUrl = (id) => (id ? `/api/mobile/v1/members/images/${id}` : null);

export const USERNAME = /^[a-z0-9_]{3,20}$/;
const RESERVED = new Set(["admin", "valiant", "valiants", "support", "help", "movement", "official", "coordinator", "staff", "root"]);

/** Checks a requested @username. Returns { username } (null clears it) or { error }. */
export function readUsername(value) {
  if (value === null || value === "") return { username: null };
  if (typeof value !== "string") return { error: "Choose a username." };
  const u = value.trim().replace(/^@/, "").toLowerCase();
  if (!USERNAME.test(u)) return { error: "3 to 20 letters, numbers or underscores." };
  if (RESERVED.has(u)) return { error: "That username is reserved. Try another." };
  return { username: u };
}

/** Replaces the member's photo or cover with a new image. Returns the new image id. */
export async function saveImage(member, kind, input) {
  const img = readImage(input);
  if (!img) return null;
  const column = kind === "cover" ? "cover_id" : "photo_id";
  const [row] = await db()`
    with img as (
      insert into member_images (member_id, kind, mime, data) values (${member.id}, ${kind}, ${img.mime}, ${img.data}) returning id
    ), old as (
      delete from member_images where member_id = ${member.id} and kind = ${kind} and id <> (select id from img) returning id
    )
    select id, (select count(*) from old)::int as removed from img`;
  await db().query(`update members set ${column} = $1 where id = $2`, [row.id, member.id]);
  return row.id;
}

export async function removeImage(member, kind) {
  const column = kind === "cover" ? "cover_id" : "photo_id";
  await db()`delete from member_images where member_id = ${member.id} and kind = ${kind}`;
  await db().query(`update members set ${column} = null where id = $1`, [member.id]);
}

/**
 * Moves the member to a new address. The place is checked against INEC's
 * register; they leave the old community chats and join the new ones.
 * Returns { ok: true } or { ok: false, errors }.
 */
export async function movePlace(member, body) {
  const resolved = await resolvePlace({
    state: text(body.state, 60),
    lga: text(body.lga, 80),
    ward: text(body.ward, 120),
    pollingUnitCode: text(body.pollingUnitCode, 24).toUpperCase(),
    unitsRequired: body.unitsAvailable !== false,
  });
  if (resolved.ok === false) return { ok: false, errors: resolved.errors };
  if (!resolved.ok) return { ok: false, errors: { state: "We couldn't check that place just now. Please try again." } };
  const { stateCode, ...place } = resolved.place;
  const before = member.data ?? {};
  const data = { ...before, ...place, movedAt: new Date().toISOString() };
  await db()`update members set data = data || ${JSON.stringify(Object.fromEntries(Object.entries(data).filter(([k, v]) => member.data?.[k] !== v)))}::jsonb where id = ${member.id}`;

  // Leave community chats that no longer match; join the new ones.
  const moved = { ...member, data };
  const keep = await ensureCommunityThreads(moved);
  const keepIds = Object.values(keep).map(Number);
  await db()`
    delete from chat_members cm using chat_threads t
    where cm.thread_id = t.id and cm.member_id = ${member.id} and t.kind = 'community'
      and not (t.id = any(${keepIds}::bigint[]))`;
  return { ok: true, member: moved };
}
