import { db } from "@/lib/db";
import { reconcileDeposit } from "@/lib/deposit-reconciliation";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit, readJson, text } from "@/lib/submissions";
import { balanceOf, naira } from "@/lib/wallet";

/**
 * POST /wallet/deposit/verify { reference }: the app calls this when the
 * member comes back from the checkout page. The server asks Monnify itself;
 * what the phone says is never trusted. Safe to call any number of times.
 */
export const POST = withMember(async (request, member) => {
  const reference = text((await readJson(request))?.reference, 128);
  const [row] = await db()`select * from wallet_ledger where reference = ${reference} and member_id = ${member.id} and kind = 'deposit'`;
  if (!row) return fail(404, "We couldn't find that payment.");
  if (row.status !== "pending") return reply({ status: row.status, balance: naira(await balanceOf(member.id)) });
  if (await overLimit(`deposit-check:${member.id}`, { limit: 30, windowMs: 60_000 })) return fail(429, "Please wait before checking again.");

  let status = "pending";
  try {
    status = await reconcileDeposit(row);
  } catch (error) {
    // Unconfirmed is not failed: the webhook or the payments cron settles it.
    console.error("[wallet] verify failed:", reference, error.message);
  }
  return reply({ status, balance: naira(await balanceOf(member.id)) });
});
