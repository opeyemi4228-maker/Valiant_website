/**
 * Rings an Android phone whose Valiant app is closed.
 *
 * Message pushes go through Expo (lib/push.js), but a call has to wake the
 * phone's own call screen, which needs a data message sent straight to
 * Firebase (FCM HTTP v1). The app's native code turns it into a ringing call
 * without the app being open. A second message stops the ringing when the
 * caller hangs up, nobody answers, or the call is picked up on another phone.
 *
 * Needs FIREBASE_SERVICE_ACCOUNT (the service account key, as JSON or as
 * base64 of it). Without it nothing is sent and calls ring only in open apps.
 * The message shape is the one expo-callkit-telecom reads on the phone.
 */

import "server-only";
import { createSign, randomUUID } from "node:crypto";
import { after } from "next/server";
import { db } from "@/lib/db";
import { sign } from "@/lib/member-auth";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
/** A ring that arrives later than this is for a call that's already over. */
const RING_TTL = "35s";
const END_TTL = "60s";

/** The service account, or null when it isn't set or can't be read. */
export function firebaseAccount(raw = process.env.FIREBASE_SERVICE_ACCOUNT) {
  if (!raw?.trim()) return null;
  try {
    const value = raw.trim();
    const a = JSON.parse(value.startsWith("{") ? value : Buffer.from(value, "base64").toString("utf8"));
    if (!a.project_id || !a.client_email || !a.private_key) throw new Error("project_id, client_email or private_key is missing");
    // Env editors often keep the newlines in the key as the two characters \n.
    return { projectId: a.project_id, email: a.client_email, key: a.private_key.replace(/\\n/g, "\n") };
  } catch (error) {
    console.error("[call-push] FIREBASE_SERVICE_ACCOUNT can't be read:", error.message);
    return null;
  }
}

let access = null; // { email, token, until }

async function accessToken(account) {
  if (access?.email === account.email && access.until > Date.now()) return access.token;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: account.email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
  const assertion = `${head}.${createSign("RSA-SHA256").update(head).sign(account.key, "base64url")}`;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Google refused the service account (${res.status})`);
  const { access_token, expires_in = 3600 } = await res.json();
  access = { email: account.email, token: access_token, until: Date.now() + (expires_in - 300) * 1000 };
  return access_token;
}

/** Sends one call event to each of a member's Android phones. Phones that removed the app are forgotten. */
async function sendToPhones(memberId, messageType, event, { ttl, exceptDevice = null }) {
  const account = firebaseAccount();
  if (!account) return;
  const phones = await db()`select voip_token from member_devices
    where member_id = ${memberId} and platform = 'android' and voip_token is not null
      and (${exceptDevice}::text is null or device <> ${exceptDevice}::text)`;
  if (!phones.length) return;
  const token = await accessToken(account);
  await Promise.all(
    phones.map(async ({ voip_token: to }) => {
      try {
        const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.projectId}/messages:send`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          // Data only (no `notification`), and high priority, or a sleeping phone would get it late.
          body: JSON.stringify({ message: { token: to, data: { messageType, [messageType]: JSON.stringify(event) }, android: { priority: "HIGH", ttl } } }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) return;
        if (res.status === 401) access = null;
        const { error } = await res.json().catch(() => ({}));
        const gone = error?.details?.some((d) => d.errorCode === "UNREGISTERED");
        if (gone) await db()`update member_devices set voip_token = null where voip_token = ${to}`;
        else console.error("[call-push] Firebase answered", res.status, error?.status ?? "");
      } catch (error) {
        console.error("[call-push] could not reach Firebase:", error.message);
      }
    })
  );
}

/**
 * Lets the phone decline without the app running (so without the member's
 * session). It only fits this one call, and only says "declined".
 */
export const declineKey = (callId) => sign("call-decline", callId);

/** `replaces`: an unanswered ring from the same caller that this call takes over from. */
export async function ringPhones(call, { peerId, callerName, origin, replaces = null }) {
  if (replaces) {
    // The phone holds one call at a time: let go of the old ring before the new one lands.
    await stopPhones(peerId, replaces, "remoteEnded");
    await new Promise((r) => setTimeout(r, 400));
  }
  const name = (callerName || "A Valiant").trim();
  await sendToPhones(
    peerId,
    "incomingCall",
    {
      eventId: call.id,
      serverCallId: call.id,
      hasVideo: call.video,
      supportsDTMF: false,
      startedAt: new Date(call.created_at).toISOString(),
      caller: { id: String(call.started_by), displayName: name },
      metadata: {
        threadId: String(call.thread_id),
        title: name,
        declineUrl: `${origin}/api/mobile/v1/calls/${call.id}/decline`,
        declineKey: declineKey(call.id),
      },
    },
    { ttl: RING_TTL }
  );
}

/** Reasons: remoteEnded, unanswered, answeredElsewhere, declinedElsewhere. */
export async function stopPhones(memberId, callId, reason, exceptDevice = null) {
  await sendToPhones(memberId, "callEnded", { eventId: randomUUID(), serverCallId: callId, reason }, { ttl: END_TTL, exceptDevice });
}

/* Sent after the response, so Firebase never slows a call down. */

const later = (work) =>
  after(async () => {
    try {
      await work();
    } catch (error) {
      console.error("[call-push]", error.message);
    }
  });

export const pushRing = (call, options) => later(() => ringPhones(call, options));

/** Picked up on one phone: the member's other phones stop ringing. */
export const pushAnswered = (memberId, callId, device) => later(() => stopPhones(memberId, callId, "answeredElsewhere", device));

const WHY = { cancelled: "remoteEnded", missed: "unanswered", declined: "declinedElsewhere" };

/** An unanswered call is over: whoever it was ringing stops ringing. */
export const pushRingOver = (call) =>
  later(async () => {
    const peers = await db()`select member_id from chat_members where thread_id = ${call.thread_id} and member_id <> ${call.started_by}`;
    await Promise.all(peers.map((p) => stopPhones(p.member_id, call.id, WHY[call.status] ?? "remoteEnded")));
  });
