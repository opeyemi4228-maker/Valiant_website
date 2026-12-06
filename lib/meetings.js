/**
 * Meetings and gatherings called by leaders.
 *
 * A meeting is for the leaders whose seats lie inside the caller's area (a
 * State Coordinator's meeting invites that state's LGA Coordinators and Ward
 * Captains). A gathering is for every member living in the area. Members RSVP
 * from the app; leaders check people in at the venue.
 */

import "server-only";
import { db } from "@/lib/db";
import { areaLabel, areaOf, contains, livesIn, RANKS, TITLES } from "@/lib/leaders";

export const meetingArea = (row) => ({ state: row.state ?? null, lga: row.lga ?? null, wardCode: row.ward_code ?? null });

const seatPlace = (seat) => ({ state: seat.state ?? null, lga: seat.lga ?? null, wardCode: seat.ward_code ?? null });

/** Whether this member (with their seat, if any) is invited. */
export function isInvited(member, seat, row) {
  if (String(row.created_by) === String(member.id)) return true;
  const area = meetingArea(row);
  if (row.kind === "gathering") return livesIn(area, member);
  if (!seat) return false;
  // National seats hold no place, so they're inside only a national meeting.
  if (seat.level === "super" || seat.level === "national") return area.state === null;
  return contains(area, seatPlace(seat));
}

/** Whether a leader may cancel the meeting and check people in: its caller, or a leader above it covering its area. */
export function canRun(seat, row) {
  if (!seat) return false;
  if (String(row.created_by) === String(seat.member_id)) return true;
  const level = row.level === "national" ? "national" : row.level;
  return RANKS[seat.level] < RANKS[level] && contains(areaOf(seat), meetingArea(row));
}

export function areaOfMeeting(row) {
  if (row.level === "national") return "All Nigeria";
  return areaLabel({ level: row.level, state: row.state, lga: row.lga, ward: row.ward_name ?? row.ward_code });
}

export function meetingView(row, { seat = null, memberId = null } = {}) {
  const start = new Date(row.starts_at);
  const end = new Date(start.getTime() + row.minutes * 60_000);
  const now = Date.now();
  return {
    id: String(row.id),
    kind: row.kind,
    title: row.title,
    details: row.details,
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    minutes: row.minutes,
    mode: row.mode,
    location: row.location,
    link: row.link,
    area: areaOfMeeting(row),
    calledBy: row.caller_name ? { name: row.caller_name, title: row.caller_level ? TITLES[row.caller_level] : null } : null,
    status: row.cancelled_at ? "cancelled" : end.getTime() < now ? "past" : start.getTime() <= now ? "live" : "upcoming",
    rsvp: row.my_answer ?? null,
    checkedIn: Boolean(row.my_checked_in),
    counts: { yes: row.yes_count ?? 0, maybe: row.maybe_count ?? 0, no: row.no_count ?? 0, checkedIn: row.checked_count ?? 0 },
    canRun: canRun(seat, row),
    mine: memberId !== null && String(row.created_by) === String(memberId),
    // A video meeting held in the app: whether its room can be joined now, and how many are in it.
    room: row.mode === "room" ? { open: roomOpen(row), startedAt: iso(row.room_started_at), endedAt: iso(row.room_ended_at), inRoom: row.in_room_count ?? 0, attended: row.attended_count ?? 0 } : null,
    recording: row.recording_status ? { status: row.recording_status, url: canRun(seat, row) ? row.recording_url : null, startedAt: iso(row.recording_started_at) } : null,
    hasTranscript: (row.transcript_count ?? 0) > 0,
  };
}

const iso = (v) => (v ? new Date(v).toISOString() : null);

/** A video meeting's room opens 30 minutes before the start and stays open up to 3 hours after the planned end. */
export function roomOpen(row) {
  if (row.mode !== "room" || row.cancelled_at) return false;
  const start = new Date(row.starts_at).getTime();
  const end = start + row.minutes * 60_000;
  const now = Date.now();
  return now >= start - 30 * 60_000 && now <= end + 3 * 60 * 60_000;
}

export const meetingRoomName = (id) => `meeting-${id}`;
export const meetingIdFromRoom = (room) => (typeof room === "string" && /^meeting-\d+$/.test(room) ? room.slice(8) : null);

/** Closes anyone still counted as in the room (they left, the room closed), adding their time. */
export async function closeAttendance(meetingId, memberId = null) {
  await db()`update meeting_rsvps set
      seconds = seconds + greatest(0, extract(epoch from (now() - joined_at))::int),
      left_at = now()
    where meeting_id = ${meetingId} and joined_at is not null and left_at is null
      and (${memberId}::bigint is null or member_id = ${memberId}::bigint)`;
}

/** Whether recordings can be made: LiveKit plus somewhere (S3-compatible) to keep them. */
export const recordingReady = () =>
  Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET && process.env.RECORDING_S3_BUCKET && process.env.RECORDING_S3_ACCESS_KEY && process.env.RECORDING_S3_SECRET);

/** Where a finished recording can be downloaded from. */
export function recordingLink(location, filename) {
  const base = process.env.RECORDING_PUBLIC_BASE_URL;
  if (base && filename) return `${base.replace(/\/$/, "")}/${filename.replace(/^\//, "")}`;
  return location || null;
}

/** Meetings with their caller, counts and this member's own RSVP. */
export async function selectMeetings({ member, seat = null, ids = null, limit = 60 }) {
  const memberId = member.id;
  const d = member.data ?? {};
  // Meetings covering where the member lives, plus (for a leader) any inside their area.
  const a = seat ? areaOf(seat) : null;
  return db()`
    select mt.*, c.data->>'name' as caller_name, cl.level as caller_level,
      (select r.answer from meeting_rsvps r where r.meeting_id = mt.id and r.member_id = ${memberId}) as my_answer,
      (select r.checked_in_at is not null from meeting_rsvps r where r.meeting_id = mt.id and r.member_id = ${memberId}) as my_checked_in,
      (select count(*) from meeting_rsvps r where r.meeting_id = mt.id and r.answer = 'yes')::int as yes_count,
      (select count(*) from meeting_rsvps r where r.meeting_id = mt.id and r.answer = 'maybe')::int as maybe_count,
      (select count(*) from meeting_rsvps r where r.meeting_id = mt.id and r.answer = 'no')::int as no_count,
      (select count(*) from meeting_rsvps r where r.meeting_id = mt.id and r.checked_in_at is not null)::int as checked_count,
      (select count(*) from meeting_rsvps r where r.meeting_id = mt.id and r.joined_at is not null and r.left_at is null)::int as in_room_count,
      (select count(*) from meeting_rsvps r where r.meeting_id = mt.id and r.first_joined_at is not null)::int as attended_count,
      (select count(*) from meeting_transcript t where t.meeting_id = mt.id)::int as transcript_count
    from meetings mt
    left join members c on c.id = mt.created_by
    left join leaders cl on cl.member_id = mt.created_by and cl.ended_at is null
    where (${ids}::bigint[] is null or mt.id = any(${ids}::bigint[]))
      and (
        ((mt.state is null or mt.state = ${d.state ?? null}) and (mt.lga is null or mt.lga = ${d.lga ?? null}) and (mt.ward_code is null or mt.ward_code = ${d.wardCode ?? null}))
        or (${Boolean(a)}::boolean and (${a?.state ?? null}::text is null or mt.state = ${a?.state ?? null})
          and (${a?.lga ?? null}::text is null or mt.lga = ${a?.lga ?? null})
          and (${a?.wardCode ?? null}::text is null or mt.ward_code = ${a?.wardCode ?? null}))
        or mt.created_by = ${memberId})
      and mt.starts_at > now() - interval '120 days'
    order by mt.starts_at desc
    limit ${limit}`;
}
