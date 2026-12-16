import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { isId, withLeader } from "@/lib/lead-api";
import { logLeader, RANKS } from "@/lib/leaders";
import { canRun, closeAttendance, isInvited, meetingInvitees, meetingView, recordingReady, selectMeetings } from "@/lib/meetings";
import { callsReady } from "@/lib/calls";
import { endRoom, muteAll, muteOne, removeFromRoom, startRecording, stopRecording } from "@/lib/meeting-room";
import { checkMeeting } from "@/lib/meeting-form";
import { fail, reply } from "@/lib/mobile-api";
import { readJson, text } from "@/lib/submissions";

const imageUrl = (id) => (id ? `/api/mobile/v1/members/images/${id}` : null);

async function load(id, member, leader) {
  if (!isId(id)) return null;
  const [row] = await selectMeetings({ member, seat: leader, ids: [id], limit: 1 });
  return row && (isInvited(member, leader, row) || canRun(leader, row)) ? row : null;
}

async function people(id) {
  const rows = await db()`
    select r.*, m.data->>'name' as name, m.photo_id, m.reference, m.data->>'ward' as ward, l.level as leader_level
    from meeting_rsvps r join members m on m.id = r.member_id
    left join leaders l on l.member_id = m.id and l.ended_at is null
    where r.meeting_id = ${id}
    order by (r.joined_at is not null and r.left_at is null) desc, r.checked_in_at desc nulls last, r.first_joined_at desc nulls last, r.updated_at desc
    limit 500`;
  return rows.map((r) => ({
    id: String(r.member_id),
    name: r.name || "A Valiant",
    photo: imageUrl(r.photo_id),
    reference: r.reference,
    ward: r.ward || "",
    answer: r.answer,
    checkedInAt: r.checked_in_at ? new Date(r.checked_in_at).toISOString() : null,
    leader: Boolean(r.leader_level),
    joinedAt: r.first_joined_at ? new Date(r.first_joined_at).toISOString() : null,
    inRoom: Boolean(r.joined_at && !r.left_at),
    removed: Boolean(r.removed_at),
    minutes: Math.round((r.seconds + (r.joined_at && !r.left_at ? Math.max(0, (Date.now() - new Date(r.joined_at).getTime()) / 1000) : 0)) / 60),
  }));
}

/** GET /lead/meetings/:id: the meeting, and who answered and who came. */
export const GET = withLeader(async (_request, member, leader, context) => {
  const { id } = await context.params;
  const row = await load(id, member, leader);
  if (!row) return fail(404, "That meeting couldn't be found.");
  return reply({ meeting: meetingView(row, { seat: leader, memberId: member.id }), people: canRun(leader, row) ? await people(row.id) : [] });
});

/**
 * POST /lead/meetings/:id
 *   { action: "cancel", reason }                 tells everyone who answered
 *   { action: "checkin", memberId | reference }  marks someone present
 *   { action: "undo-checkin", memberId }
 *   { action: "mute" | "remove" | "readmit", memberId }   the room's host controls
 *   { action: "mute-all" | "end-room" }
 *   { action: "minutes", text }                   the record of what was said and agreed
 */
export const POST = withLeader(async (request, member, leader, context) => {
  const { id } = await context.params;
  const row = await load(id, member, leader);
  if (!row) return fail(404, "That meeting couldn't be found.");
  if (!canRun(leader, row)) return fail(403, "Only whoever called this meeting, or its Coordinator or Secretary, can manage it.");
  const body = await readJson(request);

  if (body?.action === "minutes") {
    if (row.cancelled_at) return fail(409, "This meeting was cancelled.");
    if (new Date(row.starts_at).getTime() > Date.now()) return fail(422, "Minutes are kept once the meeting has started.");
    const words = text(body.text, 20000);
    if (words.length < 10) return fail(422, "Write down what was discussed and agreed.", { errors: { text: "A few lines at least." } });
    const first = !row.minutes_text;
    await db()`update meetings set minutes_text = ${words}, minutes_by = ${member.id}, minutes_at = now() where id = ${row.id}`;
    await logLeader(member.id, "meeting.minutes", null, { meeting: String(row.id) });
    if (first) {
      // Those who came are told the minutes are ready to read.
      const came = await db()`select member_id from meeting_rsvps where meeting_id = ${row.id}
        and (first_joined_at is not null or checked_in_at is not null) and member_id <> ${member.id}`;
      for (const c of came) await notify(c.member_id, { type: "system", actor: member, body: `The minutes of ${row.title} are ready.`, target: `meeting:${row.id}` });
    }
  } else if (body?.action === "cancel") {
    if (row.cancelled_at) return fail(409, "This meeting was already cancelled.");
    const reason = text(body.reason, 200);
    await db()`update meetings set cancelled_at = now() where id = ${row.id}`;
    // Everyone invited to a meeting (leaders), or who said they'd come to a gathering.
    for (const id of await meetingInvitees(row, { except: member.id })) {
      await notify(id, { type: "system", actor: member, body: `Cancelled: ${row.title}.${reason ? ` ${reason}` : ""}`, target: `meeting:${row.id}` });
    }
    await logLeader(member.id, "meeting.cancel", null, { meeting: String(row.id), reason });
  } else if (body?.action === "record-start") {
    if (row.mode !== "room" || !row.room_started_at || row.room_ended_at) return fail(409, "Start the meeting in the app before recording it.");
    if (row.recording_status === "recording") return fail(409, "This meeting is already being recorded.");
    if (!recordingReady()) return fail(503, "Recording isn't set up yet. The Movement needs to add a storage bucket for recordings.", { code: "recording_off" });
    try {
      const { egressId } = await startRecording(row);
      await db()`update meetings set recording_egress = ${egressId}, recording_status = 'recording', recording_url = null, recording_started_at = now() where id = ${row.id}`;
    } catch (error) {
      console.error("[meetings] recording failed to start:", error.message);
      return fail(503, "The recording couldn't start. Make sure someone is in the room, then try again.");
    }
    await logLeader(member.id, "meeting.record", null, { meeting: String(row.id) });
  } else if (body?.action === "record-stop") {
    if (row.recording_status !== "recording" || !row.recording_egress) return fail(409, "This meeting isn't being recorded.");
    await stopRecording(row.recording_egress);
    // The webhook fills in the file once LiveKit has finished writing it.
    await db()`update meetings set recording_status = 'processing' where id = ${row.id} and recording_status = 'recording'`;
  } else if (["mute", "mute-all", "remove", "readmit", "end-room"].includes(body?.action)) {
    if (row.mode !== "room") return fail(422, "This meeting isn't held in the app.");
    if (!callsReady()) return fail(503, "Video meetings are being switched on. Please try again soon.", { code: "calls_off" });
    const one = ["mute", "remove", "readmit"].includes(body.action);
    if (one && !isId(body.memberId)) return fail(422, "Choose someone in the meeting.");
    if (one) {
      const [there] = await db()`select r.member_id, l.level from meeting_rsvps r
        left join leaders l on l.member_id = r.member_id and l.ended_at is null
        where r.meeting_id = ${row.id} and r.member_id = ${body.memberId} and r.first_joined_at is not null`;
      if (!there) return fail(404, "They haven't joined this meeting.");
      if (body.action === "remove") {
        if (String(there.member_id) === String(member.id)) return fail(422, "Leave the meeting instead.");
        if (String(there.member_id) === String(row.created_by)) return fail(403, "You can't remove whoever called this meeting.");
        if (there.level && RANKS[there.level] < RANKS[leader.level]) return fail(403, "You can't remove a leader above you.");
      }
    }
    try {
      if (body.action === "mute") await muteOne(row, body.memberId);
      else if (body.action === "mute-all") await muteAll(row, member.id);
      else if (body.action === "readmit") await db()`update meeting_rsvps set removed_at = null where meeting_id = ${row.id} and member_id = ${body.memberId}`;
      else if (body.action === "remove") {
        // Marked first, so they can't slip back in while being taken out.
        await db()`update meeting_rsvps set removed_at = now() where meeting_id = ${row.id} and member_id = ${body.memberId}`;
        await removeFromRoom(row.id, body.memberId);
        await closeAttendance(row.id, body.memberId);
      } else {
        await endRoom(row);
        await closeAttendance(row.id);
        await db()`update meetings set room_ended_at = now() where id = ${row.id}`;
      }
    } catch (error) {
      console.error("[meetings] host control failed:", body.action, error.message);
      return fail(503, body.action === "mute" ? "They may have just left. Please try again." : "That didn't work just now. Please try again.");
    }
    await logLeader(member.id, `meeting.${body.action}`, one ? body.memberId : null, { meeting: String(row.id) });
  } else if (body?.action === "checkin" || body?.action === "undo-checkin") {
    if (row.cancelled_at) return fail(409, "This meeting was cancelled.");
    const ref = text(body.reference, 40).toUpperCase();
    const [person] = isId(body.memberId)
      ? await db()`select * from members where id = ${body.memberId}`
      : ref
        ? await db()`select * from members where upper(reference) = ${ref} or upper(coalesce(invite_code, '')) = ${ref}`
        : [];
    if (!person) return fail(404, "No member has that number. Check the card and try again.");
    const [seat] = await db()`select * from leaders where member_id = ${person.id} and ended_at is null`;
    if (body.action === "checkin" && !isInvited(person, seat ?? null, row)) {
      return fail(422, `${person.data?.name || "That member"} isn't invited to this ${row.kind}.`);
    }
    await db()`insert into meeting_rsvps (meeting_id, member_id, answer, checked_in_at, checked_in_by)
      values (${row.id}, ${person.id}, 'yes', ${body.action === "checkin" ? new Date() : null}, ${member.id})
      on conflict (meeting_id, member_id) do update set
        checked_in_at = ${body.action === "checkin" ? new Date() : null}, checked_in_by = ${member.id}, updated_at = now()`;
  } else {
    return fail(422, "Choose what to do.");
  }
  const fresh = await load(row.id, member, leader);
  return reply({ meeting: meetingView(fresh, { seat: leader, memberId: member.id }), people: await people(row.id) });
});

/**
 * PATCH /lead/meetings/:id { title, details, startsAt, minutes, mode, location, link }
 * Edits or reschedules a meeting. Everyone who answered is told when the time or place changes.
 */
export const PATCH = withLeader(async (request, member, leader, context) => {
  const { id } = await context.params;
  const row = await load(id, member, leader);
  if (!row) return fail(404, "That meeting couldn't be found.");
  if (!canRun(leader, row)) return fail(403, "Only whoever called this meeting, or its Coordinator or Secretary, can change it.");
  if (row.cancelled_at) return fail(409, "This meeting was cancelled.");
  if (row.room_started_at && !row.room_ended_at && row.mode === "room" && row.recording_status === "recording") return fail(409, "Stop the recording before changing the meeting.");
  const body = await readJson(request);
  if (!body) return fail(400, "That change couldn't be read.");
  const checked = checkMeeting(body);
  if (checked.errors) return fail(422, "Please check the highlighted fields.", { errors: checked.errors });
  const m = checked.meeting;
  if (row.room_started_at && m.mode !== "room" && row.mode === "room") return fail(409, "This meeting has already started in the app.");
  const moved = new Date(row.starts_at).getTime() !== m.startsAt.getTime() || row.mode !== m.mode || row.location !== m.location || row.link !== m.link;
  await db()`update meetings set title = ${m.title}, details = ${m.details}, starts_at = ${m.startsAt.toISOString()}, minutes = ${m.minutes},
      mode = ${m.mode}, location = ${m.location}, link = ${m.link}, updated_at = now(),
      rescheduled_at = case when ${moved} then now() else rescheduled_at end,
      -- A new time is a new reminder.
      reminded_at = case when ${new Date(row.starts_at).getTime() !== m.startsAt.getTime()} then null else reminded_at end
    where id = ${row.id}`;
  if (moved) {
    const when = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" }).format(m.startsAt);
    const where = m.mode === "room" ? "in the Valiant app" : m.mode === "online" ? "online" : `at ${m.location}`;
    for (const t of await meetingInvitees(row, { except: member.id })) await notify(t, { type: "system", actor: member, body: `Changed: ${m.title} is now ${when}, ${where}.`, target: `meeting:${row.id}` });
  }
  await logLeader(member.id, "meeting.update", null, { meeting: String(row.id), moved });
  const fresh = await load(row.id, member, leader);
  return reply({ meeting: meetingView(fresh, { seat: leader, memberId: member.id }), people: await people(row.id) });
});
