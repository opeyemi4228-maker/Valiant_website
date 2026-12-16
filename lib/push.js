/**
 * Push notifications through Expo's push service, which forwards to Apple
 * (APNs) and Google (FCM). Phones register their Expo token at POST /devices.
 *
 * Sent after the response (next/server `after`), so a slow push service never
 * delays a member's request. Tokens Expo reports as no longer registered are
 * forgotten. Message pushes use the app's `chats` channel and beep, and the
 * `message` category so Reply and Mark as read work from the notification.
 */

import "server-only";
import { after } from "next/server";
import { db } from "@/lib/db";

const ENDPOINT = "https://exp.host/--/api/v2/push/send";
const MESSAGE_CHANNEL = "chats";
const MESSAGE_SOUND = "beep.wav";

const isExpoToken = (t) => typeof t === "string" && /^Expo(nent)?PushToken\[[^\]]{10,}\]$/.test(t);

async function send(messages) {
  if (!messages.length) return;
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  // Expo takes up to 100 messages per request; a few requests go at once so a big ward isn't slow.
  const batches = [];
  for (let i = 0; i < messages.length; i += 100) batches.push(messages.slice(i, i + 100));
  const worker = async () => {
    for (let batch = batches.shift(); batch; batch = batches.shift()) await sendBatch(batch, headers);
  };
  await Promise.all(Array.from({ length: Math.min(4, batches.length) }, worker));
}

async function sendBatch(batch, headers) {
  try {
    const res = await fetch(ENDPOINT, { method: "POST", headers, body: JSON.stringify(batch), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      console.error("[push] Expo answered", res.status);
      return;
    }
    const { data = [] } = await res.json();
    const dead = data
      .map((ticket, n) => (ticket?.status === "error" && ticket?.details?.error === "DeviceNotRegistered" ? batch[n].to : null))
      .filter(Boolean);
    if (dead.length) await db()`update member_devices set expo_token = null where expo_token = any(${dead}::text[])`;
  } catch (error) {
    console.error("[push] could not reach Expo:", error.message);
  }
}

async function tokensFor(memberIds) {
  const ids = [...new Set(memberIds.map(String))];
  if (!ids.length) return [];
  const rows = await db()`select member_id, expo_token from member_devices
    where member_id = any(${ids}::bigint[]) and expo_token is not null`;
  return rows.filter((r) => isExpoToken(r.expo_token));
}

/** Pushes a notification (like, comment, dues…) to the member's phones. */
export function pushNotification(memberId, { type, body, target = null }) {
  after(async () => {
    try {
      const rows = await tokensFor([memberId]);
      const postId = target?.startsWith("post:") ? target.slice(5) : undefined;
      await send(
        rows.map((r) => ({
          to: r.expo_token,
          title: "Valiant",
          body: body.slice(0, 180),
          sound: "default",
          priority: "high",
          data: { type, target, ...(postId && { postId }) },
        }))
      );
    } catch (error) {
      console.error("[push] notification:", error.message);
    }
  });
}

const PREVIEW = { photo: "📷 Photo", voice: "🎤 Voice note", file: "📎 File" };

/** Community chats whose every message is pushed. LGA and state chats can hold
 * hundreds of thousands of members: they show as unread in the app instead. */
const PUSHED_LEVELS = new Set(["pu", "ward"]);

/**
 * Pushes a new chat message to everyone else in the thread who hasn't muted
 * it. Community chats show the group's name as the title.
 */
export function pushChatMessage({ thread, sender, body, kind = "text" }) {
  if (thread.kind === "community" && !PUSHED_LEVELS.has(thread.level)) return;
  after(async () => {
    try {
      const members = await db()`select member_id from chat_members
        where thread_id = ${thread.id} and member_id <> ${sender.id} and not muted`;
      if (!members.length) return;
      const rows = await tokensFor(members.map((m) => m.member_id));
      const name = (sender.data?.name || "A Valiant").trim();
      const text = (body || PREVIEW[kind] || "New message").slice(0, 180);
      const community = thread.kind === "community";
      await send(
        rows.map((r) => ({
          to: r.expo_token,
          title: community ? thread.title || "Your community" : name,
          body: community ? `${name.split(/\s+/)[0]}: ${text}` : text,
          sound: MESSAGE_SOUND,
          channelId: MESSAGE_CHANNEL,
          categoryId: "message",
          priority: "high",
          data: { type: "chat", threadId: String(thread.id), ...(community ? {} : { peerId: String(sender.id) }) },
        }))
      );
    } catch (error) {
      console.error("[push] chat:", error.message);
    }
  });
}
