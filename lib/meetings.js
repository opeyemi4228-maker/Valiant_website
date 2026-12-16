/**
 * Meetings and gatherings called by leaders.
 *
 * A meeting is for the leaders whose seats lie inside the caller's area (a
 * State Secretary's meeting invites the state's other officers and everyone
 * leading its LGAs, wards and polling units). A gathering is for every member
 * living in the area. Members RSVP from the app; leaders check people in at
 * the venue or the app counts who joined the video room; the Secretary keeps
 * the minutes.
 */

import "server-only";
import { db } from "@/lib/db";
import { areaLabel, areaOf, can, contains, livesIn, RANKS, seatPlace, titleOf } from "@/lib/leaders";

export const meetingArea = (row) => ({ state: row.state ?? null, lga: row.lga ?? null, wardCode: row.ward_code ?? null, puCode: row.pu_code ?? null });

/** The level a meeting called over an area belongs to. */
export const levelOfArea = (a) => (a.puCode ? "pu" : a.wardCode ? "ward" : a.lga ? "lga" : a.state ? "state" : "national");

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

/**
 * Whether a leader may run the meeting (change or cancel it, check people in,
 * host the video room, keep the minutes): its caller, or a Coordinator or
 * Secretary at its level or above whose area covers it.
 */
export function canRun(seat, row) {
  if (!seat) return false;
  if (String(row.created_by) === String(seat.member_id)) return true;
  if (!can(seat, "meetings")) return false;
  return RANKS[seat.level] <= RANKS[row.level] && contains(areaOf(seat), meetingArea(row));
}

/**
 * Who a meeting invites, as member ids: for a meeting, every leader whose
 * seat lies inside its area; for a gathering, those who answered (members
 * number in the thousands, so they read it in their notifications instead).
 */
export async function meetingInvitees(row, { except = null, answered = false } = {}) {
  const a = meetingArea(row);
  if (row.kind === "gathering" || answered) {
    const rows = await db()`select member_id from meeting_rsvps where meeting_id = ${row.id} and answer in ('yes', 'maybe')
      and (${except}::bigint is null or member_id <> ${except}::bigint)`;
    return rows.map((r) => r.member_id);
  }
  const rows = await db()`select member_id from leaders l
    where l.ended_at is null and l.level <> 'super'
      and (${except}::bigint is null or l.member_id <> ${except}::bigint)
      and (${a.state}::text is null or l.state = ${a.state})
      and (${a.lga}::text is null or l.lga = ${a.lga})
      and (${a.wardCode}::text is null or l.ward_code = ${a.wardCode})
      and (${a.puCode}::text is null or l.pu_code = ${a.puCode})
      and not exists (select 1 from meeting_rsvps r where r.meeting_id = ${row.id} and r.member_id = l.member_id and r.answer = 'no')`;
  return rows.map((r) => r.member_id);
}

export function areaOfMeeting(row) {
  if (row.level === "national") return "All Nigeria";
  return areaLabel({ level: row.level, state: row.state, lga: row.lga, ward: row.ward_name ?? row.ward_code, pu: row.pu_name ?? row.pu_code });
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
    calledBy: row.caller_name ? { name: row.caller_name, title: row.caller_level ? titleOf(row.caller_level, row.caller_role ?? "coordinator") : null } : null,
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
    // The minutes the Secretary (or whoever runs it) recorded; every invitee may read them.
    minutesNote: row.minutes_text ? { text: row.minutes_text, by: row.minutes_by_name || null, at: iso(row.minutes_at) } : null,
    rescheduled: Boolean(row.rescheduled_at),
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
    select mt.*, c.data->>'name' as caller_name, cl.level as caller_level, cl.role as caller_role, mb.data->>'name' as minutes_by_name,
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
    left join members mb on mb.id = mt.minutes_by
    where (${ids}::bigint[] is null or mt.id = any(${ids}::bigint[]))
      and (
        ((mt.state is null or mt.state = ${d.state ?? null}) and (mt.lga is null or mt.lga = ${d.lga ?? null}) and (mt.ward_code is null or mt.ward_code = ${d.wardCode ?? null})
          and (mt.pu_code is null or mt.pu_code = ${d.pollingUnitCode ?? null}))
        or (${Boolean(a)}::boolean and (${a?.state ?? null}::text is null or mt.state = ${a?.state ?? null})
          and (${a?.lga ?? null}::text is null or mt.lga = ${a?.lga ?? null})
          and (${a?.wardCode ?? null}::text is null or mt.ward_code = ${a?.wardCode ?? null})
          and (${a?.puCode ?? null}::text is null or mt.pu_code = ${a?.puCode ?? null}))
        or mt.created_by = ${memberId})
      and mt.starts_at > now() - interval '120 days'
    order by mt.starts_at desc
    limit ${limit}`;
}
