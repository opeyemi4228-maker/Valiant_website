import { callsReady } from "@/lib/calls";
import { db } from "@/lib/db";
import { leadershipOf } from "@/lib/leaders";
import { openMeetingRoom, meetingPass } from "@/lib/meeting-room";
import { canRun, closeAttendance, isInvited, meetingView, roomOpen, selectMeetings } from "@/lib/meetings";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { readJson } from "@/lib/submissions";

/**
 * POST /meetings/:id/room { action: "join" | "leave" }
 * Joining a video meeting held in the app: a pass into its room, and the
 * time the member spends there is counted for the attendance report.
 */
export const POST = withMember(async (request, member, context) => {
  const { id } = await context.params;
  if (!/^\d{1,18}$/.test(id)) return fail(404, "That meeting couldn't be found.");
  const body = await readJson(request);
  const seat = await leadershipOf(member.id);
  const [row] = await selectMeetings({ member, seat, ids: [id], limit: 1 });
  if (!row || !(isInvited(member, seat, row) || canRun(seat, row))) return fail(404, "That meeting couldn't be found.");

  if (body?.action === "leave") {
    await closeAttendance(row.id, member.id);
    return reply({ ok: true });
  }
  if (row.mode !== "room") return fail(422, "This meeting isn't held in the app.");
  if (row.cancelled_at) return fail(409, "This meeting was cancelled.");
  if (!roomOpen(row)) {
    const early = new Date(row.starts_at).getTime() - Date.now() > 0;
    return fail(409, early ? "The room opens 30 minutes before the meeting starts." : "This meeting has ended.", { code: early ? "too_early" : "ended" });
  }
  if (!callsReady()) return fail(503, "Video meetings are being switched on. Please try again soon.", { code: "calls_off" });

  const [mine] = await db()`select removed_at from meeting_rsvps where meeting_id = ${row.id} and member_id = ${member.id}`;
  if (mine?.removed_at) return fail(403, "The host removed you from this meeting.", { code: "removed" });

  if (!row.room_started_at) {
    await openMeetingRoom(row);
    await db()`update meetings set room_started_at = coalesce(room_started_at, now()), room_ended_at = null where id = ${row.id}`;
  }
  await closeAttendance(row.id, member.id);
  await db()`insert into meeting_rsvps (meeting_id, member_id, answer, joined_at, first_joined_at, left_at)
    values (${row.id}, ${member.id}, 'yes', now(), now(), null)
    on conflict (meeting_id, member_id) do update set joined_at = now(), left_at = null,
      first_joined_at = coalesce(meeting_rsvps.first_joined_at, now()), answer = coalesce(meeting_rsvps.answer, 'yes'), updated_at = now()`;
  const host = canRun(seat, row);
  const pass = await meetingPass(row, member, { host });
  const [fresh] = await selectMeetings({ member, seat, ids: [id], limit: 1 });
  return reply({ meeting: meetingView(fresh, { seat, memberId: member.id }), host, ...pass });
});
