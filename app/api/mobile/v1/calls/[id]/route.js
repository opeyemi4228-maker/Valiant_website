import { pushAnswered } from "@/lib/call-push";
import { threadFor } from "@/lib/chat";
import { callsReady, callView, finish, joinPass, peopleIn, settle } from "@/lib/calls";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { readJson, text } from "@/lib/submissions";

const isId = (v) => /^[0-9a-f-]{36}$/i.test(v);

/** The call, if this member is in its chat. */
async function load(member, id) {
  if (!isId(id)) return null;
  const [c] = await db()`
    select c.*, m.data->>'name' as starter_name from calls c left join members m on m.id = c.started_by where c.id = ${id}`;
  if (!c) return null;
  const thread = await threadFor(member, c.thread_id);
  return thread ? { c, thread } : null;
}

/** GET /calls/:id: where a call stands: ringing, live, or how it ended. The caller's phone watches this. */
export const GET = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  let found = await load(member, id);
  // Only this call is checked: the caller's phone learns it was missed right away.
  if (found && (await settle(found.c))) found = await load(member, id);
  if (!found) return fail(404, "This call has ended.");
  return reply({ call: callView(found.c, member.id) });
});

/**
 * POST /calls/:id { action }: answer, decline, end (hang up), join or leave
 * (huddles). Answering and joining hand back a pass into the call's room.
 */
export const POST = withMember(async (request, member, context) => {
  const { id } = await context.params;
  const body = await readJson(request);
  const action = body?.action;
  const found = await load(member, id);
  if (!found) return fail(404, "This call has ended.");
  const { c } = found;
  const mine = String(c.started_by) === String(member.id);
  const over = !["ringing", "live"].includes(c.status);

  if (action === "answer" || action === "join") {
    if (!callsReady()) return fail(503, "Calls are being switched on. Please try again soon.", { code: "calls_off" });
    if (over) return fail(410, c.kind === "huddle" ? "This huddle has ended." : "This call has ended.");
    let call = c;
    if (c.kind === "direct" && c.status === "ringing") {
      if (mine) return fail(409, "Waiting for them to answer.");
      const [u] = await db()`update calls set status = 'live', answered_at = now() where id = ${c.id} and status = 'ringing' returning *`;
      if (!u) return fail(410, "This call has ended.");
      call = { ...u, starter_name: c.starter_name };
      // Their other phones stop ringing. This one is named so its own call isn't ended.
      const device = text(body.device, 120);
      if (device) pushAnswered(member.id, c.id, device);
    }
    return reply({ call: callView(call, member.id), ...(await joinPass(call, member)) });
  }
  if (action === "decline") {
    if (c.kind !== "direct" || mine) return fail(422, "Only the person being called can decline.");
    await finish(c.id, c.status === "ringing" ? "declined" : "ended");
    return reply({ ok: true });
  }
  if (action === "end") {
    if (c.kind === "huddle") return fail(422, "Leave the huddle instead.");
    if (!over) await finish(c.id, c.status === "ringing" ? "cancelled" : "ended");
    return reply({ ok: true });
  }
  if (action === "leave") {
    if (c.kind !== "huddle") return fail(422, "Hang up instead.");
    if (!over && callsReady()) {
      // When the last person leaves, the huddle ends. LiveKit's webhook says the same thing; whichever comes first wins.
      const left = await peopleIn(c);
      if (left !== null && left <= 1) await finish(c.id, "ended");
    }
    return reply({ ok: true });
  }
  return fail(422, "That isn't something you can do with a call.");
});
