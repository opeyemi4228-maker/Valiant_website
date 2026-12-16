/**
 * Voice and video calls in the app. Direct calls ring one member; huddles
 * are open voice or video rooms in a community chat. The audio and video go
 * through LiveKit (set LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET);
 * this keeps the record of each call and writes it into the chat.
 */

import "server-only";
import { AccessToken, RoomServiceClient } from "livekit-server-sdk";
import { pushRingOver } from "@/lib/call-push";
import { db } from "@/lib/db";
import { notify } from "@/lib/feed";

/** How long a call rings before it counts as missed. */
export const RING_SECONDS = 40;
/** Most people in one huddle. */
export const HUDDLE_MAX = 50;

export const callsReady = () => Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET);

const roomName = (id) => `valiant-${id}`;

/**
 * A short-lived pass into one call's room, for one member. Data carries live
 * captions and raised hands; LiveKit stamps the sender on every packet.
 */
export async function joinPass(call, member) {
  const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
    identity: String(member.id),
    name: member.data?.name || "A Valiant",
    ttl: "3h",
  });
  at.addGrant({ roomJoin: true, room: roomName(call.id), canPublish: true, canSubscribe: true, canPublishData: true });
  return { url: process.env.LIVEKIT_URL, token: await at.toJwt() };
}

function rooms() {
  const host = process.env.LIVEKIT_URL.replace(/^ws/, "http");
  return new RoomServiceClient(host, process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);
}

/** Creates the call's room up front so it closes itself soon after everyone leaves. */
export async function openRoom(call) {
  try {
    await rooms().createRoom({ name: roomName(call.id), emptyTimeout: 60, departureTimeout: 20, maxParticipants: call.kind === "huddle" ? HUDDLE_MAX : 2 });
  } catch (error) {
    console.error("[calls] createRoom failed:", error.message);
  }
}

/** How many people are in the call's room right now, or null if LiveKit can't say. */
const headcounts = new Map();

/**
 * How many people are in a call's room. `{ cached: true }` reuses an answer
 * up to 10 seconds old, so a chat list polled by a whole state doesn't ask
 * LiveKit once per member.
 */
export async function peopleIn(call, { cached = false } = {}) {
  const key = String(call.id);
  const hit = headcounts.get(key);
  if (cached && hit && Date.now() - hit.at < 10_000) return hit.n;
  try {
    const n = (await rooms().listParticipants(roomName(call.id))).length;
    if (headcounts.size > 2000) headcounts.clear();
    headcounts.set(key, { n, at: Date.now() });
    return n;
  } catch {
    return null;
  }
}

export const callIdFromRoom = (room) => (typeof room === "string" && room.startsWith("valiant-") ? room.slice(8) : null);

/** True when a call rang too long without an answer, or was left open far too long. */
export const isStale = (c) =>
  (c.status === "ringing" && Date.now() - new Date(c.created_at).getTime() > RING_SECONDS * 1000) ||
  (c.status === "live" && Date.now() - new Date(c.created_at).getTime() > 6 * 3600 * 1000);

/** Settles one call that went stale (missed or ended) and says whether it did. Cheap: no table scan. */
export async function settle(c) {
  if (!c || !isStale(c)) return false;
  await finish(c.id, c.status === "ringing" ? "missed" : "ended");
  return true;
}

/** The call ringing or live in a chat, if any, with the caller's name. A call that rang too long is missed first. */
export async function liveCall(threadId) {
  const [row] = await db()`
    select c.*, m.data->>'name' as starter_name from calls c left join members m on m.id = c.started_by
    where c.thread_id = ${threadId} and c.status in ('ringing', 'live')`;
  if (await settle(row)) return null;
  return row ?? null;
}

/** A call as the app sees it. */
export function callView(c, me) {
  return {
    id: c.id,
    threadId: String(c.thread_id),
    kind: c.kind,
    video: c.video,
    status: c.status,
    mine: String(c.started_by) === String(me),
    startedBy: { id: String(c.started_by ?? ""), name: c.starter_name || "A Valiant" },
    createdAt: new Date(c.created_at).toISOString(),
    answeredAt: c.answered_at ? new Date(c.answered_at).toISOString() : null,
  };
}

/**
 * Ends a call once, however many times it's asked (both phones, the webhook),
 * and writes what happened into the chat as a call record.
 */
export async function finish(id, outcome) {
  const [c] = await db()`
    update calls set status = ${outcome}, ended_at = now()
    where id = ${id} and status in ('ringing', 'live') returning *`;
  if (!c) return null;
  // It was still ringing: phones with the app closed stop too.
  if (c.kind === "direct" && !c.answered_at) pushRingOver(c);
  const seconds = c.answered_at ? Math.max(1, Math.round((Date.now() - new Date(c.answered_at).getTime()) / 1000)) : 0;
  // A huddle's start is already in the chat; only its end is added.
  const call = { id: c.id, kind: c.kind, video: c.video, outcome: outcome === "cancelled" ? "missed" : outcome, seconds };
  await db()`
    with ins as (
      insert into chat_messages (thread_id, sender_id, body, meta) values (${c.thread_id}, ${c.started_by}, '', ${JSON.stringify({ call })}::jsonb)
    )
    update chat_threads set last_message_at = now() where id = ${c.thread_id}`;
  if (c.kind === "direct" && call.outcome === "missed") {
    const [peer] = await db()`
      select cm.member_id, s.data->>'name' as caller from chat_members cm left join members s on s.id = ${c.started_by}
      where cm.thread_id = ${c.thread_id} and cm.member_id <> ${c.started_by}`;
    if (peer) {
      await notify(peer.member_id, {
        type: "call",
        actor: { id: c.started_by },
        body: `Missed ${c.video ? "video" : "voice"} call from ${(peer.caller || "a Valiant").split(" ")[0]}`,
        target: `chat:${c.thread_id}`,
      });
    }
  }
  return c;
}

let sweptAt = 0;

/**
 * Calls that rang without an answer become missed; calls left open far too
 * long are closed. The cron runs it every minute; `{ now: false }` lets a
 * busy route run it at most every 15 seconds per server instance, so polls
 * never scan the table each time.
 */
export async function sweep({ now = true } = {}) {
  if (!now && Date.now() - sweptAt < 15_000) return;
  sweptAt = Date.now();
  const stale = await db()`
    select id, status from calls
    where (status = 'ringing' and created_at < now() - make_interval(secs => ${RING_SECONDS}))
       or (status = 'live' and created_at < now() - interval '6 hours')`;
  await Promise.all(stale.map((s) => finish(s.id, s.status === "ringing" ? "missed" : "ended")));
}

/** What a call record says in the chat list. */
export function callLine(call, fromMe) {
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  if (call.kind === "huddle") return `${call.video ? "Video huddle" : "Huddle"} ${call.outcome === "started" ? "started" : "ended"}`;
  const what = call.video ? "video call" : "voice call";
  if (call.outcome === "ended") return cap(what);
  if (call.outcome === "declined") return fromMe ? `${cap(what)}, declined` : `Declined ${what}`;
  return fromMe ? `${cap(what)}, no answer` : `Missed ${what}`;
}
