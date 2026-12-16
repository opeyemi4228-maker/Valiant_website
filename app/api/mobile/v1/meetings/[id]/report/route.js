import { db } from "@/lib/db";
import { leadershipOf, titleOf } from "@/lib/leaders";
import { canRun, isInvited, meetingArea, meetingView, selectMeetings } from "@/lib/meetings";
import { fail, reply, withMember } from "@/lib/mobile-api";

/**
 * GET /meetings/:id/report: everything about a meeting, to download after
 * it: details, who was invited, who answered, who joined (and for how long),
 * who was checked in, the transcript and the recording. Whoever runs the
 * meeting sees everything; someone who attended gets the same report
 * without others' contact details or the recording.
 */
export const GET = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^\d{1,18}$/.test(id)) return fail(404, "That meeting couldn't be found.");
  const seat = await leadershipOf(member.id);
  const [row] = await selectMeetings({ member, seat, ids: [id], limit: 1 });
  if (!row) return fail(404, "That meeting couldn't be found.");
  const host = canRun(seat, row);
  const [me] = await db()`select first_joined_at, checked_in_at from meeting_rsvps where meeting_id = ${id} and member_id = ${member.id}`;
  if (!host && !(isInvited(member, seat, row) && (me?.first_joined_at || me?.checked_in_at))) {
    return fail(403, "The report is for whoever ran the meeting, and those who attended it.");
  }

  // How many were invited: leaders inside the area for a meeting, members there for a gathering.
  const a = meetingArea(row);
  const [[invited], people, transcript] = await Promise.all([
    row.kind === "meeting"
      ? db()`select count(*)::int as n from leaders l where l.ended_at is null and l.level <> 'super' and l.member_id <> ${row.created_by}
          and (${a.state}::text is null or l.state = ${a.state}) and (${a.lga}::text is null or l.lga = ${a.lga})
          and (${a.wardCode}::text is null or l.ward_code = ${a.wardCode}) and (${a.puCode}::text is null or l.pu_code = ${a.puCode})`
      : db()`select count(*)::int as n from members m
          where (${a.state}::text is null or m.data->>'state' = ${a.state}) and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
            and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})`,
    db()`select r.*, m.reference, m.phone, m.data->>'name' as name, m.data->>'ward' as ward, m.data->>'lga' as lga, l.level as leader_level, l.role as leader_role,
        r.seconds + case when r.joined_at is not null and r.left_at is null then greatest(0, extract(epoch from (now() - r.joined_at))::int) else 0 end as total_seconds
      from meeting_rsvps r join members m on m.id = r.member_id
      left join leaders l on l.member_id = m.id and l.ended_at is null
      where r.meeting_id = ${id}
      order by r.first_joined_at nulls last, r.checked_in_at nulls last, m.data->>'name'`,
    db()`select speaker, body, said_at from meeting_transcript where meeting_id = ${id} order by said_at, id limit 5000`,
  ]);

  const view = meetingView(row, { seat, memberId: member.id });
  const attended = people.filter((p) => p.first_joined_at || p.checked_in_at);
  const roomMinutes = row.room_started_at ? Math.round(((row.room_ended_at ? new Date(row.room_ended_at) : new Date()).getTime() - new Date(row.room_started_at).getTime()) / 60000) : null;
  return reply({
    meeting: view,
    summary: {
      invited: invited.n,
      going: people.filter((p) => p.answer === "yes").length,
      maybe: people.filter((p) => p.answer === "maybe").length,
      declined: people.filter((p) => p.answer === "no").length,
      attended: attended.length,
      joinedOnline: people.filter((p) => p.first_joined_at).length,
      checkedIn: people.filter((p) => p.checked_in_at).length,
      roomMinutes,
      transcriptLines: transcript.length,
    },
    people: people.map((p) => ({
      name: p.name || "A Valiant",
      reference: p.reference,
      phone: host ? p.phone : null,
      place: [p.ward && `${p.ward} Ward`, p.lga].filter(Boolean).join(", "),
      role: p.leader_level ? titleOf(p.leader_level, p.leader_role) : null,
      answer: p.answer,
      joinedAt: p.first_joined_at ? new Date(p.first_joined_at).toISOString() : null,
      leftAt: p.left_at ? new Date(p.left_at).toISOString() : null,
      minutes: Math.round(Number(p.total_seconds) / 60),
      checkedInAt: p.checked_in_at ? new Date(p.checked_in_at).toISOString() : null,
    })),
    transcript: transcript.map((t) => ({ speaker: t.speaker, text: t.body, at: new Date(t.said_at).toISOString() })),
    recording: host && row.recording_status ? { status: row.recording_status, url: row.recording_url } : null,
    host,
  });
});
