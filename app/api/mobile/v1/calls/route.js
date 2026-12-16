import { pushAnswered, pushRing } from "@/lib/call-push";
import { blocked, callUnlock, threadFor } from "@/lib/chat";
import { callsReady, callView, finish, joinPass, liveCall, openRoom } from "@/lib/calls";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit, readJson, text } from "@/lib/submissions";

/**
 * POST /calls { threadId, video }: calls from a chat. In a direct chat it
 * rings the other member; in a community chat it starts a huddle, or joins
 * the one already going. If the other member is already ringing you, this
 * answers their call instead of starting a second one.
 */
export const POST = withMember(async (request, member) => {
  if (!callsReady()) return fail(503, "Calls are being switched on. Please try again soon.", { code: "calls_off" });
  if (member.status === "rejected") return fail(403, "Your membership was not approved, so you can't make calls.");
  const body = await readJson(request);
  if (!body) return fail(400, "That call couldn't be started. Please try again.");
  const thread = await threadFor(member, body.threadId);
  if (!thread) return fail(404, "This chat isn't available to you.");
  if (thread.kind === "direct" && (await blocked(member.id, thread.peer.id))) return fail(403, "You can't call this member.");
  if (await overLimit(`call:${member.id}`, { limit: 12, windowMs: 10 * 60 * 1000 })) {
    return fail(429, "You've started a lot of calls. Please wait a few minutes.");
  }
  const video = Boolean(body.video);

  const device = text(body.device, 120) || null;
  let replaces = null;
  let call = await liveCall(thread.id);
  if (call && call.kind === "direct" && call.status === "ringing" && String(call.started_by) !== String(member.id)) {
    // They're calling you right now: pick up.
    [call] = await db()`update calls set status = 'live', answered_at = now() where id = ${call.id} and status = 'ringing' returning *`;
    if (call && device) pushAnswered(member.id, call.id, device);
  } else if (call && call.kind === "direct" && String(call.started_by) === String(member.id) && call.status === "ringing") {
    // Calling again while it's still ringing: end the old one and ring afresh.
    await finish(call.id, "cancelled");
    replaces = call.id;
    call = null;
  }
  if (!call && thread.kind === "direct") {
    // Answering a ring is always allowed; starting one needs a few messages each way first.
    const unlock = await callUnlock(thread.id, member.id, thread.peer.id);
    if (unlock.mine || unlock.theirs) {
      return fail(403, "Calls open once you've both sent a few messages. It keeps every Valiant safe from unwanted calls.", { code: "call_locked", callUnlock: unlock });
    }
  }
  if (!call) {
    const kind = thread.kind === "direct" ? "direct" : "huddle";
    try {
      [call] = await db()`
        insert into calls (thread_id, kind, video, started_by, status)
        values (${thread.id}, ${kind}, ${video}, ${member.id}, ${kind === "direct" ? "ringing" : "live"}) returning *`;
      // Wakes the other member's phone if the app is closed there.
      if (kind === "direct") pushRing(call, { peerId: thread.peer.id, callerName: member.data?.name, origin: new URL(request.url).origin, replaces });
    } catch {
      // Someone else started one in the same moment; join theirs.
      call = await liveCall(thread.id);
      if (!call) return fail(409, "That call couldn't be started. Please try again.");
    }
    if (String(call.started_by) === String(member.id)) {
      await openRoom(call);
      if (kind === "huddle") {
        await db()`
          with ins as (
            insert into chat_messages (thread_id, sender_id, body, meta)
            values (${thread.id}, ${member.id}, '', ${JSON.stringify({ call: { id: call.id, kind, video, outcome: "started", seconds: 0 } })}::jsonb)
          )
          update chat_threads set last_message_at = now() where id = ${thread.id}`;
      }
    }
  }
  const pass = await joinPass(call, member);
  return reply({ call: callView({ ...call, starter_name: call.starter_name ?? (String(call.started_by) === String(member.id) ? member.data?.name : null) }, member.id), ...pass }, 201);
});
