/**
 * The member feed behind the app's Home tab: who can see a post, how a post
 * is shaped for the app, and the notifications posts produce.
 *
 * A post is written to one audience. A member sees posts written to their
 * own ward, their own LGA, their own state and the whole nation, and nothing
 * else: "local by default, national when it matters".
 */

import "server-only";
import { db } from "@/lib/db";
import { pushNotification } from "@/lib/push";

export const AUDIENCES = ["ward", "lga", "state", "nation"];

/** The key a post to `scope` is filed under, for this member. Null if they have no such place. */
export function scopeKey(member, scope) {
  const d = member.data ?? {};
  if (scope === "ward") return d.wardCode || null;
  if (scope === "lga") return d.state && d.lga ? `${d.state}|${d.lga}` : null;
  if (scope === "state") return d.state || null;
  if (scope === "nation") return "";
  return null;
}

/** "Ward 04", "Awka South LGA", "Anambra", "All Nigeria": how the app names an audience. */
export function audienceLabel(member, scope) {
  const d = member.data ?? {};
  if (scope === "ward") return d.ward ? `${d.ward} Ward` : "Your ward";
  if (scope === "lga") return d.lga ? `${d.lga} LGA` : "Your LGA";
  if (scope === "state") return d.state === "Federal Capital Territory" ? "FCT" : d.state || "Your state";
  return "All Nigeria";
}

/** The four audiences this member can post to and read, with their labels. */
export function audiencesFor(member) {
  return AUDIENCES.filter((s) => scopeKey(member, s) !== null).map((s) => ({ scope: s, label: audienceLabel(member, s) }));
}

/** The (scope, key) pairs a member can read, as two parallel arrays for SQL. */
export function readable(member, only) {
  const scopes = only === "local" ? ["ward", "lga"] : only === "state" ? ["state"] : only === "nation" ? ["nation"] : AUDIENCES;
  const pairs = scopes.map((s) => [s, scopeKey(member, s)]).filter(([, k]) => k !== null);
  return { scopes: pairs.map(([s]) => s), keys: pairs.map(([, k]) => k) };
}

const firstName = (name) => (name || "").trim().split(/\s+/)[0] || "A Valiant";

/** A post row (joined with its author) as the app sees it. */
export function postView(row, viewerId, mediaBase) {
  return {
    id: String(row.id),
    author: {
      id: String(row.author_id),
      name: row.author_name || "A Valiant",
      place: row.author_ward ? `${row.author_ward} Ward` : row.author_lga || row.author_state || "",
      verified: row.author_status === "verified",
      isMe: String(row.author_id) === String(viewerId),
      photo: row.author_photo ? `/api/mobile/v1/members/images/${row.author_photo}` : null,
    },
    body: row.body,
    media: (row.media ?? []).map((m) => ({ url: `${mediaBase}/${m.id}`, width: m.width, height: m.height })),
    scope: row.scope,
    likes: row.like_count,
    liked: Boolean(row.liked),
    saved: Boolean(row.saved),
    comments: row.comment_count,
    reposts: row.repost_count ?? 0,
    reposted: Boolean(row.reposted),
    // Shown when the post reached this list because the viewer reposted it.
    repostedBy: row.via_my_repost && String(row.author_id) !== String(viewerId) ? { id: String(viewerId), name: "You", isMe: true } : null,
    kind: "post",
    // A leader's field report: "Ward Secretary · Ado 'A' Idofin Ward".
    dispatch: row.dispatch || null,
    pinned: Boolean(row.pinned_at),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/**
 * Tells a member something happened. Never notifies anyone about their own
 * action, and never lets a failed notification break the request that caused it.
 */
export async function notify(memberId, { type, actor = null, body, target = null }) {
  if (!memberId || (actor && String(actor.id) === String(memberId))) return;
  try {
    await db()`insert into notifications (member_id, type, actor_id, body, target)
      values (${memberId}, ${type}, ${actor?.id ?? null}, ${body}, ${target})`;
    pushNotification(memberId, { type, body, target });
  } catch (error) {
    console.error("[notify] failed:", error.message);
  }
}

export const actorName = (member) => firstName(member.data?.name);

/** Base64 image bodies the app may upload: JPEG or PNG, at most this many bytes each once decoded. */
export const MAX_IMAGE_BYTES = 450 * 1024;
export const MAX_IMAGES = 4;

/** Validates one uploaded image. Returns { mime, data, width, height } or null. */
export function readImage(input) {
  if (!input || typeof input !== "object") return null;
  const mime = input.mime === "image/png" ? "image/png" : input.mime === "image/jpeg" ? "image/jpeg" : null;
  const data = typeof input.data === "string" ? input.data.replace(/^data:[^,]+,/, "") : "";
  if (!mime || !data || !/^[A-Za-z0-9+/=\s]+$/.test(data)) return null;
  const clean = data.replace(/\s/g, "");
  const bytes = Math.floor((clean.length * 3) / 4);
  if (bytes > MAX_IMAGE_BYTES) return null;
  // The bytes must really be the declared kind: a JPEG starts FF D8 FF, a PNG
  // with its 8-byte signature. Anything else (HTML, SVG, a script) is refused.
  if (!clean.startsWith(mime === "image/png" ? "iVBORw0KGgo" : "/9j/")) return null;
  const dim = (n) => (Number.isInteger(n) && n > 0 && n <= 8000 ? n : null);
  return { mime, data: data.replace(/\s/g, ""), width: dim(input.width), height: dim(input.height) };
}

export const mediaBase = (request) => `${new URL(request.url).origin}/api/mobile/v1/media`;

/** Selects posts with their author, the viewer's like and photo ids. */
export async function selectPosts({ me, scopes, keys, pinned, beforeAt, beforeId, limit, ids = null, author = null, media = false, saved = false, liked = false, withReposts = false }) {
  return db()`
    select p.*, m.data->>'name' as author_name, m.data->>'ward' as author_ward, m.data->>'lga' as author_lga,
      m.data->>'state' as author_state, m.status as author_status, m.photo_id as author_photo,
      exists (select 1 from post_likes l where l.post_id = p.id and l.member_id = ${me}) as liked,
      exists (select 1 from post_saves sv where sv.post_id = p.id and sv.member_id = ${me}) as saved,
      exists (select 1 from post_reposts rp where rp.post_id = p.id and rp.member_id = ${me}) as reposted,
      (${withReposts}::boolean and p.author_id <> ${me} and exists (select 1 from post_reposts rq where rq.post_id = p.id and rq.member_id = ${me})) as via_my_repost,
      coalesce((select json_agg(json_build_object('id', pm.id, 'width', pm.width, 'height', pm.height) order by pm.position)
        from post_media pm where pm.post_id = p.id), '[]'::json) as media
    from posts p
    join members m on m.id = p.author_id
    join unnest(${scopes}::text[], ${keys}::text[]) as a(scope, key) on p.scope = a.scope and p.scope_key = a.key
    where p.hidden_at is null
      and (${ids}::bigint[] is null or p.id = any(${ids}::bigint[]))
      and (${author}::bigint is null or p.author_id = ${author}::bigint
        or (${withReposts}::boolean and exists (select 1 from post_reposts rr where rr.post_id = p.id and rr.member_id = ${author}::bigint)))
      and (${liked}::boolean = false or exists (select 1 from post_likes lk where lk.post_id = p.id and lk.member_id = ${me}))
      and (${media}::boolean = false or exists (select 1 from post_media x where x.post_id = p.id))
      and (${saved}::boolean = false or exists (select 1 from post_saves y where y.post_id = p.id and y.member_id = ${me}))
      and (${pinned}::boolean is null or (p.pinned_at is not null) = ${pinned}::boolean)
      and (${beforeAt}::timestamptz is null or (p.created_at, p.id) < (${beforeAt}::timestamptz, ${beforeId}::bigint))
    order by p.created_at desc, p.id desc
    limit ${limit}`;
}

/** Shared authorization for post subresources as well as the post itself. */
export async function canReadPost(member, id) {
  const { scopes, keys } = readable(member, "all");
  const [row] = await db()`select p.id from posts p
    join unnest(${scopes}::text[], ${keys}::text[]) as a(scope, key)
      on p.scope = a.scope and p.scope_key = a.key
    where p.id = ${id} and p.hidden_at is null`;
  return Boolean(row);
}
