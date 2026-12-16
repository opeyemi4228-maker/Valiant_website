import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { isId, withLeader } from "@/lib/lead-api";
import { areaLabel, areaOf, livesIn, logLeader, RANKS, rosterView, seatTitle, titleOf } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { readJson, text } from "@/lib/submissions";

async function memberInArea(id, leader) {
  if (!isId(id)) return null;
  const [row] = await db()`
    select m.*, l.level as leader_level, l.role as leader_role, l.id as leader_id, l.state as l_state, l.lga as l_lga, l.ward as l_ward, l.pu as l_pu,
      (select count(*) from members r where r.data->>'referredBy' = m.reference)::int as recruited
    from members m left join leaders l on l.member_id = m.id and l.ended_at is null
    where m.id = ${id}`;
  return row && livesIn(areaOf(leader), row) ? row : null;
}

/** GET /lead/members/:id: one member in the leader's area, with their recent dues and reports. */
export const GET = withLeader(async (_request, _member, leader, context) => {
  const { id } = await context.params;
  const row = await memberInArea(id, leader);
  if (!row) return fail(404, "That member isn't in your area.");
  const [dues, [reports]] = await Promise.all([
    db()`select period, amount_kobo, created_at from dues_charges where member_id = ${row.id} order by period desc limit 6`,
    db()`select count(*) filter (where status = 'open')::int as open, count(*)::int as total from member_reports where reported_id = ${row.id}`,
  ]);
  return reply({
    member: rosterView(row),
    seat: row.leader_level ? { id: String(row.leader_id), title: titleOf(row.leader_level, row.leader_role), area: areaLabel({ level: row.leader_level, state: row.l_state, lga: row.l_lga, ward: row.l_ward, pu: row.l_pu }) } : null,
    dues: dues.map((d) => ({ period: d.period, amount: Number(d.amount_kobo) / 100, paidAt: new Date(d.created_at).toISOString() })),
    reports,
  });
}, "members");

/**
 * POST /lead/members/:id { action: "verify" | "reject" | "reopen", note }
 * Verification by the member's own leaders. The member is told either way.
 */
export const POST = withLeader(async (request, member, leader, context) => {
  const { id } = await context.params;
  const row = await memberInArea(id, leader);
  if (!row) return fail(404, "That member isn't in your area.");
  const body = await readJson(request);
  const action = body?.action;
  const note = text(body?.note, 300);
  if (!["verify", "reject", "reopen"].includes(action)) return fail(422, "Choose verify or reject.");
  if (action === "reject" && note.length < 5) return fail(422, "Say why, so the member knows what to fix.", { errors: { note: "Add a short reason." } });
  if (String(row.id) === String(member.id)) return fail(422, "Another leader must review your own membership.");
  // A Ward Coordinator living in the same ward as their State Coordinator must
  // not be able to reject them: only someone above a leader reviews their membership.
  if (row.leader_level && RANKS[row.leader_level] <= RANKS[leader.level]) {
    return fail(403, `Only a leader above the ${titleOf(row.leader_level, row.leader_role)} can review their membership.`);
  }

  const status = action === "verify" ? "verified" : action === "reject" ? "rejected" : "pending";
  await db()`update members set status = ${status}, status_note = ${action === "reject" ? note : null}, reviewed_at = now() where id = ${row.id}`;
  await logLeader(member.id, `member.${action}`, row.id, { note: note || null });
  const by = `your ${seatTitle(leader)}`;
  if (action === "verify") await notify(row.id, { type: "system", actor: member, body: `Your membership has been verified by ${by}. Welcome, Valiant!`, target: "me" });
  if (action === "reject") await notify(row.id, { type: "system", actor: member, body: `Your membership needs attention: ${note}`, target: "me" });

  const [fresh] = await db()`select m.*, l.level as leader_level, l.role as leader_role from members m left join leaders l on l.member_id = m.id and l.ended_at is null where m.id = ${row.id}`;
  return reply({ member: rosterView(fresh) });
}, "verify");
