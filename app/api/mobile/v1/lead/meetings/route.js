import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { withLeader } from "@/lib/lead-api";
import { areaOf, logLeader, TITLES } from "@/lib/leaders";
import { canRun, isInvited, meetingView, selectMeetings } from "@/lib/meetings";
import { fail, reply } from "@/lib/mobile-api";
import { checkMeeting } from "@/lib/meeting-form";
import { overLimit, readJson } from "@/lib/submissions";

/**
 * GET /lead/meetings: meetings and gatherings the leader is invited to or
 * runs: those called above them that cover their seat, and those called in
 * their own area.
 */
export const GET = withLeader(async (_request, member, leader) => {
  const rows = await selectMeetings({ member, seat: leader, limit: 100 });
  const visible = rows.filter((r) => isInvited(member, leader, r) || canRun(leader, r));
  return reply({ meetings: visible.map((r) => meetingView(r, { seat: leader, memberId: member.id })) });
});

/**
 * POST /lead/meetings { kind, title, details, startsAt, minutes, mode, location, link }
 * Calls a meeting (for the leaders in this leader's area) or a gathering (for
 * every member there). Invitees are told in their notifications.
 */
export const POST = withLeader(async (request, member, leader) => {
  if (await overLimit(`meeting:${member.id}`, { limit: 15, windowMs: 24 * 60 * 60 * 1000 })) {
    return fail(429, "You've called several meetings today. Please wait before calling another.");
  }
  const body = await readJson(request);
  if (!body) return fail(400, "That meeting couldn't be read.");
  const kind = body.kind === "gathering" ? "gathering" : "meeting";
  const checked = checkMeeting(body);
  if (checked.errors) return fail(422, "Please check the highlighted fields.", { errors: checked.errors });
  const { title, details, mode, minutes, startsAt, location, link } = checked.meeting;

  const a = areaOf(leader);
  const level = a.wardCode ? "ward" : a.lga ? "lga" : a.state ? "state" : "national";
  const [row] = await db()`
    insert into meetings (created_by, kind, level, state, lga, ward_code, title, details, starts_at, minutes, mode, location, link)
    values (${member.id}, ${kind}, ${level}, ${a.state}, ${a.lga}, ${a.wardCode}, ${title}, ${details}, ${startsAt.toISOString()},
      ${minutes}, ${mode}, ${location}, ${link})
    returning id`;
  await logLeader(member.id, `${kind}.create`, null, { meeting: String(row.id) });

  const when = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" }).format(startsAt);
  const message = `${TITLES[leader.level]} ${member.data?.name?.split(" ")[0] ?? ""} called a ${mode === "room" ? `video ${kind}` : kind}: ${title}, ${when}.`.replace(/\s+/g, " ");
  if (kind === "meeting") {
    // Leaders whose seats lie inside this area: a few hundred at most, so each is told (and pushed).
    const invitees = await db()`select member_id from leaders l
      where l.ended_at is null and l.member_id <> ${member.id} and l.level in ('state', 'lga', 'ward')
        and (${a.state}::text is null or l.state = ${a.state})
        and (${a.lga}::text is null or l.lga = ${a.lga})
        and (${a.wardCode}::text is null or l.ward_code = ${a.wardCode})`;
    for (const i of invitees) await notify(i.member_id, { type: "system", actor: member, body: message, target: `meeting:${row.id}` });
  } else {
    // Members in the area: one insert, no pushes (a state can hold tens of thousands).
    await db()`insert into notifications (member_id, type, actor_id, body, target)
      select m.id, 'system', ${member.id}, ${message}, ${`meeting:${row.id}`} from members m
      where m.id <> ${member.id}
        and (${a.state}::text is null or m.data->>'state' = ${a.state})
        and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
        and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode})`;
  }
  const [made] = await selectMeetings({ member, seat: leader, ids: [row.id], limit: 1 });
  return reply({ meeting: meetingView(made, { seat: leader, memberId: member.id }) }, 201);
});
