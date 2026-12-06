import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";

/** DELETE /wallet/payout-accounts/:id: forgets a saved bank account. */
export const DELETE = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That account isn't saved.");
  const gone = await db()`delete from payout_accounts where id = ${id} and member_id = ${member.id} returning id`;
  if (!gone.length) return fail(404, "That account isn't saved.");
  return reply({ ok: true });
});
