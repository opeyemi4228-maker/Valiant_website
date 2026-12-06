import { WebhookReceiver } from "livekit-server-sdk";
import { callIdFromRoom, finish } from "@/lib/calls";
import { db } from "@/lib/db";
import { removeFromRoom } from "@/lib/meeting-room";
import { closeAttendance, meetingIdFromRoom, recordingLink } from "@/lib/meetings";

/**
 * LiveKit tells us when a call's room closes, or when someone leaves a
 * direct call (so the other phone hangs up too). Set this URL as a webhook
 * in the LiveKit project: https://valiants.me/api/calls/livekit/webhook
 */
export async function POST(request) {
  const key = process.env.LIVEKIT_API_KEY;
  const secret = process.env.LIVEKIT_API_SECRET;
  if (!key || !secret) return new Response("Not configured", { status: 503 });
  let event;
  try {
    event = await new WebhookReceiver(key, secret).receive(await request.text(), request.headers.get("authorization") ?? "");
  } catch {
    return new Response("Bad signature", { status: 401 });
  }
  // Meetings held in the app: attendance, the room closing, and recordings.
  const meetingId = meetingIdFromRoom(event.room?.name ?? event.egressInfo?.roomName);
  if (meetingId) {
    if (event.event === "participant_joined" && /^\d+$/.test(event.participant?.identity ?? "")) {
      // Back with an old pass after being removed: out again.
      const [gone] = await db()`select 1 from meeting_rsvps where meeting_id = ${meetingId} and member_id = ${event.participant.identity} and removed_at is not null`;
      if (gone) await removeFromRoom(meetingId, event.participant.identity);
    } else if (event.event === "participant_left" && /^\d+$/.test(event.participant?.identity ?? "")) {
      await closeAttendance(meetingId, event.participant.identity);
    } else if (event.event === "room_finished") {
      await closeAttendance(meetingId);
      await db()`update meetings set room_ended_at = now(),
          recording_status = case when recording_status = 'recording' then 'processing' else recording_status end
        where id = ${meetingId}`;
    } else if (event.event === "egress_ended" && event.egressInfo) {
      const file = event.egressInfo.fileResults?.[0] ?? event.egressInfo.file;
      const ok = file && (file.location || file.filename) && !event.egressInfo.error;
      await db()`update meetings set
          recording_status = ${ok ? "ready" : "failed"},
          recording_url = ${ok ? recordingLink(file.location, file.filename) : null}
        where id = ${meetingId} and recording_egress = ${event.egressInfo.egressId}`;
    }
    return new Response("ok");
  }
  const id = callIdFromRoom(event.room?.name);
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return new Response("ok");
  if (event.event === "room_finished") {
    await finish(id, "ended");
  } else if (event.event === "participant_left") {
    const [c] = await db()`select kind, status from calls where id = ${id}`;
    if (c?.kind === "direct" && c.status === "live") await finish(id, "ended");
  }
  return new Response("ok");
}
