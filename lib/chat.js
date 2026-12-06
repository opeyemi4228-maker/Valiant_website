/**
 * Chats behind the app's Chats tab. Every member is in four community
 * chats, one per place they belong to, decided by their address, never by
 * an invite. Direct chats are between any two members (see chats/direct).
 */

import "server-only";
import { db } from "@/lib/db";

/** The member's four places, closest first, as chat keys and names. */
export function placesOf(member) {
  const d = member.data ?? {};
  const out = [];
  if (d.pollingUnitCode) out.push({ level: "pu", key: d.pollingUnitCode, title: d.pollingUnit || "Your polling unit" });
  if (d.wardCode) out.push({ level: "ward", key: d.wardCode, title: `${d.ward} Ward` });
  if (d.state && d.lga) out.push({ level: "lga", key: `${d.state}|${d.lga}`, title: `${d.lga} LGA` });
  if (d.state) out.push({ level: "state", key: d.state, title: d.state === "Federal Capital Territory" ? "FCT" : `${d.state} State` });
  return out;
}

/** Makes sure the member's community threads exist and they're listed in them. Returns thread ids by level. */
export async function ensureCommunityThreads(member) {
  const places = placesOf(member);
  if (!places.length) return {};
  const levels = places.map((p) => p.level);
  const keys = places.map((p) => p.key);
  const rows = await db()`
    with want as (select * from unnest(${levels}::text[], ${keys}::text[]) as w(level, place_key)),
    made as (
      insert into chat_threads (kind, level, place_key)
      select 'community', level, place_key from want
      on conflict (level, place_key) do nothing
      returning id, level, place_key
    ),
    all_threads as (
      select id, level, place_key from made
      union
      select t.id, t.level, t.place_key from chat_threads t join want w on t.level = w.level and t.place_key = w.place_key
    ),
    joined as (
      insert into chat_members (thread_id, member_id, last_read_at)
      select id, ${member.id}, now() from all_threads
      on conflict do nothing
    )
    select id, level from all_threads`;
  return Object.fromEntries(rows.map((r) => [r.level, String(r.id)]));
}

/**
 * The thread, if this member may read it: a community thread for a place
 * they live in now, or a direct thread they're part of. Otherwise null.
 */
export async function threadFor(member, id) {
  if (!/^\d+$/.test(String(id))) return null;
  const [t] = await db()`select * from chat_threads where id = ${id}`;
  if (!t) return null;
  if (t.kind === "community") {
    const place = placesOf(member).find((p) => p.level === t.level && p.key === t.place_key);
    if (!place) return null;
    await db()`insert into chat_members (thread_id, member_id, last_read_at) values (${t.id}, ${member.id}, now()) on conflict do nothing`;
    return { ...t, title: place.title };
  }
  const [peer] = await db()`
    select m.id, m.data->>'name' as name, m.data->>'ward' as ward, m.data->>'pollingUnit' as pu, m.status,
      cm.last_read_at as read_at, cm.delivered_at, m.photo_id,
      exists (select 1 from chat_members x where x.thread_id = ${t.id} and x.member_id = ${member.id}) as mine
    from chat_members cm join members m on m.id = cm.member_id
    where cm.thread_id = ${t.id} and cm.member_id <> ${member.id}`;
  if (!peer?.mine) return null;
  return { ...t, title: peer.name || "A Valiant", peer };
}

/** Messages each side must send in a direct chat before either may call. Stops cold calls from strangers. */
export const CALL_UNLOCK = 3;

/** How many more messages each side needs before calls open: { mine, theirs }, 0 when done. */
export async function callUnlock(threadId, me, peerId) {
  const [c] = await db()`
    select count(*) filter (where sender_id = ${me})::int as mine,
           count(*) filter (where sender_id = ${peerId})::int as theirs
    from chat_messages where thread_id = ${threadId} and deleted_at is null and meta is null`;
  return { mine: Math.max(0, CALL_UNLOCK - c.mine), theirs: Math.max(0, CALL_UNLOCK - c.theirs) };
}

/** "pairKey" for a direct thread: the two ids, smaller first, so A→B and B→A are the same chat. */
export const pairKey = (a, b) => [String(a), String(b)].sort((x, y) => Number(x) - Number(y)).join(":");

/** Whether either member has blocked the other. */
export async function blocked(a, b) {
  const [r] = await db()`select exists (
    select 1 from chat_blocks where (member_id = ${a} and blocked_id = ${b}) or (member_id = ${b} and blocked_id = ${a})
  ) as x`;
  return r.x;
}

/** A message row (with sender name, media, reactions and the message it answers) as the app sees it. */
export function messageView(r, me, mediaBase) {
  const gone = Boolean(r.deleted_at);
  const reactions = {};
  for (const x of gone ? [] : (r.reactions ?? [])) {
    const e = (reactions[x.emoji] ??= { emoji: x.emoji, count: 0, mine: false });
    e.count += 1;
    if (String(x.member_id) === String(me)) e.mine = true;
  }
  const quoted = r.reply && !gone
    ? {
        id: String(r.reply.id),
        name: String(r.reply.sender_id) === String(me) ? "You" : r.reply.sender_name || "A Valiant",
        body: r.reply.deleted ? "Message deleted" : r.reply.body || (r.reply.audio ? "Voice note" : r.reply.photo ? "Photo" : r.reply.file ? "File" : ""),
      }
    : null;
  return {
    id: String(r.id),
    sender: r.sender_id ? { id: String(r.sender_id), name: r.sender_name || "A Valiant", isMe: String(r.sender_id) === String(me) } : null,
    body: gone ? "" : r.body,
    deleted: gone,
    media: gone
      ? []
      : (r.media ?? []).map((m) =>
          m.name
            ? { kind: "file", url: `${mediaBase}/${m.id}`, name: m.name, size: m.size ?? null, mime: m.mime, width: null, height: null }
            : m.mime?.startsWith("audio/")
              ? { kind: "audio", url: `${mediaBase}/${m.id}`, width: null, height: null, durationMs: m.duration_ms ?? null, wave: m.wave ?? null }
              : { kind: "image", url: `${mediaBase}/${m.id}`, width: m.width, height: m.height }
        ),
    reactions: Object.values(reactions).sort((a, b) => b.count - a.count),
    replyTo: quoted,
    call: r.meta?.call ?? null,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

export const chatMediaBase = (request) => `${new URL(request.url).origin}/api/mobile/v1/chats/media`;

/**
 * Selects messages in a thread with sender names, media, reactions and the
 * message each one answers. `changedSince` instead returns older messages
 * (id <= afterId) that changed after that time: deletions and reactions.
 */
export function selectMessages(threadId, { afterId = null, beforeId = null, limit = 40, changedSince = null, messageId = null }) {
  return db()`
    select msg.*, m.data->>'name' as sender_name,
      coalesce((select json_agg(json_build_object('id', cm.id, 'width', cm.width, 'height', cm.height,
          'mime', cm.mime, 'duration_ms', cm.duration_ms, 'wave', cm.wave, 'name', cm.name, 'size', cm.size) order by cm.position)
        from chat_media cm where cm.message_id = msg.id), '[]'::json) as media,
      coalesce((select json_agg(json_build_object('emoji', r.emoji, 'member_id', r.member_id) order by r.created_at)
        from chat_reactions r where r.message_id = msg.id), '[]'::json) as reactions,
      (select json_build_object('id', q.id, 'body', q.body, 'deleted', q.deleted_at is not null, 'sender_id', q.sender_id,
          'sender_name', qm.data->>'name',
          'photo', exists (select 1 from chat_media x where x.message_id = q.id and x.mime like 'image/%'),
          'audio', exists (select 1 from chat_media x where x.message_id = q.id and x.mime like 'audio/%' and x.name is null),
          'file', exists (select 1 from chat_media x where x.message_id = q.id and x.name is not null))
        from chat_messages q left join members qm on qm.id = q.sender_id where q.id = msg.reply_to) as reply
    from chat_messages msg left join members m on m.id = msg.sender_id
    where msg.thread_id = ${threadId}
      and (${messageId}::bigint is null or msg.id = ${messageId}::bigint)
      and (${changedSince}::timestamptz is null
        or (msg.updated_at > ${changedSince}::timestamptz and msg.id <= ${afterId}::bigint))
      and (${changedSince}::timestamptz is not null or ${afterId}::bigint is null or msg.id > ${afterId}::bigint)
      and (${beforeId}::bigint is null or msg.id < ${beforeId}::bigint)
    order by case when ${Boolean(afterId && !changedSince)} then msg.id end asc, msg.id desc limit ${limit}`;
}

/** Base64 voice notes the app may upload: AAC in MP4 (m4a) or WebM, at most two minutes. */
export const MAX_VOICE_BYTES = 900 * 1024;
export const MAX_VOICE_MS = 2 * 60 * 1000 + 2000;

/** Validates one uploaded voice note. Returns { mime, data, durationMs, wave } or null. */
export function readVoice(input) {
  if (!input || typeof input !== "object") return null;
  const mime = ["audio/mp4", "audio/m4a", "audio/aac", "audio/webm", "audio/3gpp"].includes(input.mime) ? (input.mime === "audio/m4a" ? "audio/mp4" : input.mime) : null;
  const data = typeof input.data === "string" ? input.data.replace(/^data:[^,]+,/, "").replace(/\s/g, "") : "";
  if (!mime || !data || !/^[A-Za-z0-9+/=]+$/.test(data)) return null;
  if (Math.floor((data.length * 3) / 4) > MAX_VOICE_BYTES) return null;
  const durationMs = Math.round(Number(input.durationMs));
  if (!(durationMs >= 500 && durationMs <= MAX_VOICE_MS)) return null;
  const wave = Array.isArray(input.wave) ? input.wave.slice(0, 48).map((n) => Math.max(0, Math.min(10, Math.round(Number(n) || 0)))) : null;
  return { mime, data, durationMs, wave };
}

/**
 * Documents in chats. Vercel caps a request at 4.5 MB and base64 adds a
 * third, so 3 MB is the most a file can be and still arrive in one piece.
 */
export const MAX_FILE_BYTES = 3 * 1024 * 1024;
export const MAX_FILES = 1;

/** Validates one uploaded document. Returns { name, mime, size, data } or { error }. */
export function readFile(input) {
  if (!input || typeof input !== "object") return { error: "That file couldn't be read." };
  const name = (typeof input.name === "string" ? input.name : "").replace(/[\\/\u0000-\u001f]/g, "").trim().slice(0, 120) || "file";
  const mime = typeof input.mime === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(input.mime) ? input.mime.toLowerCase() : "application/octet-stream";
  const data = typeof input.data === "string" ? input.data.replace(/^data:[^,]+,/, "").replace(/\s/g, "") : "";
  if (!data || !/^[A-Za-z0-9+/=]+$/.test(data)) return { error: "That file couldn't be read." };
  const size = Math.floor((data.length * 3) / 4);
  if (size > MAX_FILE_BYTES) return { error: "Files can be up to 3 MB.", tooBig: true };
  return { name, mime, size, data };
}

/** One emoji (with skin tone or joiners), or null. */
export function readEmoji(v) {
  if (typeof v !== "string") return null;
  const e = v.trim();
  if (!e || e.length > 16 || !/^\p{Extended_Pictographic}/u.test(e) || /[\p{L}\p{N}\s]/u.test(e)) return null;
  return e;
}
