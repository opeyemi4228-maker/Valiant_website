import { liveCall, callView } from "@/lib/calls";
import { blocked, callUnlock, chatMediaBase, MAX_FILES, MAX_FILE_BYTES, messageView, readFile, readVoice, selectMessages, threadFor } from "@/lib/chat";
import { pushChatMessage } from "@/lib/push";
import { db } from "@/lib/db";
import { alertLeaders } from "@/lib/leaders";
import { MAX_IMAGES, readImage } from "@/lib/feed";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { scan } from "@/lib/moderation";
import { overLimit, readJson, text } from "@/lib/submissions";

const idOrNull = (v) => (v && /^\d+$/.test(v) ? v : null);

/** How many Valiants live in a place. One static query per level, so each uses its index. */
function countPlace(level, key) {
  if (level === "pu") return db()`select count(*)::int as n from members where data->>'pollingUnitCode' = ${key}`;
  if (level === "ward") return db()`select count(*)::int as n from members where data->>'wardCode' = ${key}`;
  if (level === "lga") {
    const [state, lga] = key.split("|");
    return db()`select count(*)::int as n from members where data->>'state' = ${state} and data->>'lga' = ${lga}`;
  }
  return db()`select count(*)::int as n from members where data->>'state' = ${key}`;
}

/**
 * GET /chats/:id?after=<id>&since=<time>&before=<id>: a thread and its
 * messages, oldest first. `after` is how the open chat polls for new
 * messages, and with `since` it also gets older messages that changed
 * (deleted or reacted to). `before` loads older ones. Reading marks the
 * thread read. `now` is the server's clock, for the next `since`.
 */
export const GET = withMember(async (request, member, context) => {
  const { id } = await context.params;
  const thread = await threadFor(member, id);
  if (!thread) return fail(404, "This chat isn't available to you.");
  const url = new URL(request.url);
  const afterId = idOrNull(url.searchParams.get("after"));
  const beforeId = idOrNull(url.searchParams.get("before"));
  const since = url.searchParams.get("since");
  const changedSince = afterId && since && !Number.isNaN(Date.parse(since)) ? new Date(since).toISOString() : null;
  const now = new Date().toISOString();
  const limit = afterId ? 100 : 40;
  const [rows, counts, , changed, call] = await Promise.all([
    selectMessages(thread.id, { afterId, beforeId, limit: limit + 1 }),
    afterId ? Promise.resolve([{ n: null }]) : thread.kind === "community" ? countPlace(thread.level, thread.place_key) : Promise.resolve([{ n: 2 }]),
    db()`update chat_members set last_read_at = now(), delivered_at = now() where thread_id = ${thread.id} and member_id = ${member.id}`,
    changedSince ? selectMessages(thread.id, { afterId, changedSince, limit: 60 }) : Promise.resolve([]),
    liveCall(thread.id),
  ]);
  const base = chatMediaBase(request);
  const page = rows.slice(0, limit);
  const unlock = thread.kind === "direct" && thread.peer ? await callUnlock(thread.id, member.id, thread.peer.id) : null;
  return reply({
    thread: {
      id: String(thread.id),
      kind: thread.kind,
      level: thread.level,
      title: thread.title,
      members: counts[0]?.n ?? null,
      peer: thread.peer
        ? {
            id: String(thread.peer.id),
            name: thread.peer.name || "A Valiant",
            place: thread.peer.ward ? `${thread.peer.ward} Ward` : "",
            verified: thread.peer.status === "verified",
            photo: thread.peer.photo_id ? `/api/mobile/v1/members/images/${thread.peer.photo_id}` : null,
          }
        : null,
      // Calls open once both sides have sent a few messages.
      canCall: thread.kind === "community" || (unlock ? unlock.mine === 0 && unlock.theirs === 0 : false),
      callUnlock: unlock,
      peerDeliveredAt: thread.peer?.delivered_at ? new Date(thread.peer.delivered_at).toISOString() : null,
      // When the other member last opened this chat: messages sent before it show as read.
      peerReadAt: thread.peer?.read_at ? new Date(thread.peer.read_at).toISOString() : null,
    },
    messages: (afterId ? page : page.reverse()).map((r) => messageView(r, member.id, base)),
    changed: changed.map((r) => messageView(r, member.id, base)),
    more: rows.length > limit,
    nextAfter: afterId && page.length ? String(page[page.length - 1].id) : afterId,
    // A huddle going on in this community chat, or a call ringing in this direct chat.
    call: call ? callView(call, member.id) : null,
    now,
  });
});

/** POST /chats/:id { body, images, voice, replyTo }: sends a message: words, photos or a voice note. */
export const POST = withMember(async (request, member, context) => {
  const { id } = await context.params;
  if (member.status === "rejected") return fail(403, "Your membership was not approved, so you can't send messages.");
  const thread = await threadFor(member, id);
  if (!thread) return fail(404, "This chat isn't available to you.");
  if (thread.kind === "direct" && (await blocked(member.id, thread.peer.id))) return fail(403, "You can't message this member.");
  if (await overLimit(`chat:${member.id}`, { limit: 40, windowMs: 60 * 1000 })) {
    return fail(429, "You're sending messages very fast. Please slow down a little.");
  }
  const body = await readJson(request, Math.max((MAX_IMAGES + 2) * 640 * 1024, Math.ceil((MAX_FILE_BYTES * 4) / 3) + 64 * 1024));
  if (!body) return fail(400, "That message couldn't be read. Please try again.");
  const words = text(body.body, 4000);
  const images = (Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : []).map(readImage);
  if (images.some((i) => !i)) return fail(413, "One of the photos is too large. Each must be under 450 KB.");
  const voice = body.voice ? readVoice(body.voice) : null;
  if (body.voice && !voice) return fail(413, "That voice note couldn't be sent. Voice notes can be up to two minutes long.");
  const files = (Array.isArray(body.files) ? body.files.slice(0, MAX_FILES) : []).map(readFile);
  const badFile = files.find((f) => f.error);
  if (badFile) return fail(badFile.tooBig ? 413 : 422, badFile.error);
  if (!words && !images.length && !voice && !files.length) return fail(422, "Write a message first.");
  let replyTo = null;
  if (body.replyTo && /^\d+$/.test(String(body.replyTo))) {
    const [q] = await db()`select id from chat_messages where id = ${String(body.replyTo)} and thread_id = ${thread.id}`;
    replyTo = q ? q.id : null;
  }
  const flags = scan(words);

  const [msg] = await db()`
    with ins as (
      insert into chat_messages (thread_id, sender_id, body, flagged, reply_to)
      values (${thread.id}, ${member.id}, ${words}, ${flags.length ? flags : null}, ${replyTo}) returning *
    ), bump as (
      update chat_threads set last_message_at = now() where id = ${thread.id}
    ), seen as (
      update chat_members set last_read_at = now() where thread_id = ${thread.id} and member_id = ${member.id}
    )
    select * from ins`;
  if (images.length || voice || files.length) {
    try {
      await db().transaction([
        ...images.map((img, i) => db()`insert into chat_media (message_id, position, mime, width, height, data)
          values (${msg.id}, ${i}, ${img.mime}, ${img.width}, ${img.height}, ${img.data})`),
        ...(voice
          ? [db()`insert into chat_media (message_id, position, mime, duration_ms, wave, data)
              values (${msg.id}, ${images.length}, ${voice.mime}, ${voice.durationMs}, ${voice.wave}, ${voice.data})`]
          : []),
        ...files.map((f, i) => db()`insert into chat_media (message_id, position, mime, name, size, data)
          values (${msg.id}, ${images.length + (voice ? 1 : 0) + i}, ${f.mime}, ${f.name}, ${f.size}, ${f.data})`),
      ]);
    } catch (error) {
      await db()`delete from chat_messages where id = ${msg.id}`.catch(() => {});
      throw error;
    }
  }
  // Safety: a worrying message still goes through, but the sender's own Ward
  // Captain and LGA Coordinator are told (at most a few times an hour per sender).
  if (flags.length && !(await overLimit(`alert:chat:${member.id}`, { limit: 3, windowMs: 60 * 60 * 1000 }))) {
    const where = member.data?.ward ? ` in ${member.data.ward} Ward` : "";
    await alertLeaders(member, {
      body: `Safety alert: a chat message from ${member.data?.name || "a member"}${where} was flagged (${flags.join(", ")}). Please check in with them.`,
      target: `lead-member:${member.id}`,
      reach: "local",
    });
  }
  const [row] = await selectMessages(thread.id, { messageId: msg.id, limit: 1 });
  pushChatMessage({ thread, sender: member, body: words, kind: files.length ? "file" : voice ? "voice" : images.length ? "photo" : "text" });
  return reply({ message: messageView({ ...row, sender_name: member.data?.name }, member.id, chatMediaBase(request)) }, 201);
});
