import { db } from "@/lib/db";
import { leadershipOf } from "@/lib/leaders";
import { isInvited, meetingView, selectMeetings } from "@/lib/meetings";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { readJson } from "@/lib/submissions";

/** POST /meetings/:id { answer: "yes" | "no" | "maybe" }: RSVP to a meeting or gathering. */
export const POST = withMember(async (request, member, context) => {
  const { id } = await context.params;
  if (!/^\d{1,18}$/.test(id)) return fail(404, "That meeting couldn't be found.");
  const body = await readJson(request);
  const answer = ["yes", "no", "maybe"].includes(body?.answer) ? body.answer : null;
  if (!answer) return fail(422, "Choose yes, no or maybe.");
  const seat = await leadershipOf(member.id);
  const [row] = await selectMeetings({ member, seat, ids: [id], limit: 1 });
  if (!row || !isInvited(member, seat, row)) return fail(404, "That meeting couldn't be found.");
  const view = meetingView(row, { seat, memberId: member.id });
  if (view.status === "cancelled") return fail(409, "This meeting was cancelled.");
  if (view.status === "past") return fail(409, "This meeting has already held.");
  await db()`insert into meeting_rsvps (meeting_id, member_id, answer) values (${row.id}, ${member.id}, ${answer})
    on conflict (meeting_id, member_id) do update set answer = excluded.answer, updated_at = now()`;
  const [fresh] = await selectMeetings({ member, seat, ids: [id], limit: 1 });
  return reply({ meeting: meetingView(fresh, { seat, memberId: member.id }) });
});
