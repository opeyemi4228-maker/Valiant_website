import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { isId, withLeader } from "@/lib/lead-api";
import { areaLabel, canManage, logLeader, seatTitle } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { readJson, text } from "@/lib/submissions";

/**
 * DELETE /lead/team/:appointmentId { reason }: ends an appointment. Whoever
 * could appoint the seat (its Coordinator for a Secretary or Finance Director,
 * a Coordinator above it) may remove its holder; a leader may also step down
 * from their own seat. The history row is kept.
 */
export const DELETE = withLeader(async (request, member, leader, context) => {
  const { id } = await context.params;
  if (!isId(id)) return fail(404, "That appointment couldn't be found.");
  const [row] = await db()`select * from leaders where id = ${id} and ended_at is null`;
  if (!row) return fail(404, "That appointment has already ended.");
  const self = String(row.member_id) === String(member.id);
  if (!self && !canManage(leader, row)) return fail(403, "Only the Coordinator who could appoint this seat can remove its holder.");
  if (self && row.level === "super") {
    const [{ n }] = await db()`select count(*)::int as n from leaders where level = 'super' and ended_at is null`;
    if (n <= 1) return fail(422, "You're the only Super Admin. Appoint another before you step down.");
  }
  const body = await readJson(request);
  const reason = text(body?.reason, 300) || null;

  const [ended] = await db()`update leaders set ended_at = now(), ended_by = ${member.id}, end_reason = ${reason}
    where id = ${id} and ended_at is null returning *`;
  if (!ended) return fail(409, "That appointment has already ended.");
  await logLeader(member.id, self ? "leader.step_down" : "leader.remove", row.member_id, { level: row.level, role: row.role, place: row.place_key, reason });
  if (!self) {
    await notify(row.member_id, {
      type: "system",
      actor: member,
      body: `Your appointment as ${seatTitle(row)} for ${areaLabel(row)} has ended.${reason ? ` ${reason}` : ""} Thank you for your service.`,
      target: "me",
    });
  }
  return reply({ ok: true });
});
