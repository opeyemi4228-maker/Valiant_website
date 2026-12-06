import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { initializeTransaction, monnifyReady } from "@/lib/monnify";
import { overLimit, readJson } from "@/lib/submissions";
import { kobo, memberEmail } from "@/lib/wallet";

const MIN = 100;
const MAX = 500_000;

/**
 * POST /wallet/deposit { amount }: starts a card, transfer or USSD payment
 * on Monnify's checkout page. The money is credited only once the server
 * itself confirms it with Monnify (verify route or webhook).
 */
export const POST = withMember(async (request, member) => {
  if (!monnifyReady()) return fail(503, "Adding money opens soon. You can still pay dues once your wallet has funds.");
  if (await overLimit(`deposit:${member.id}`, { limit: 10, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "Too many attempts. Please wait a little before trying again.");
  }
  const amount = Math.floor(Number((await readJson(request))?.amount));
  if (!Number.isFinite(amount) || amount < MIN || amount > MAX) {
    return fail(422, `Enter an amount between ₦${MIN.toLocaleString("en-NG")} and ₦${MAX.toLocaleString("en-NG")}.`);
  }
  const reference = `dep_${member.id}_${randomUUID().slice(0, 12)}`;
  await db()`insert into wallet_ledger (member_id, kind, amount_kobo, status, reference, detail)
    values (${member.id}, 'deposit', ${kobo(amount)}, 'pending', ${reference}, ${JSON.stringify({ via: "checkout" })}::jsonb)`;
  try {
    const origin = new URL(request.url).origin;
    const name = member.data?.name || `Valiant ${member.reference}`;
    const t = await initializeTransaction({
      amountNaira: amount,
      reference,
      customerEmail: memberEmail(member),
      customerName: name,
      description: "Valiant wallet top-up",
      redirectUrl: `${origin}/api/mobile/v1/wallet/return?ref=${encodeURIComponent(reference)}`,
    });
    return reply({ reference, checkoutUrl: t.checkoutUrl }, 201);
  } catch (error) {
    console.error("[wallet] init failed:", error.message);
    await db()`update wallet_ledger set status = 'failed', settled_at = now() where reference = ${reference}`;
    return fail(502, "The payment page couldn't open just now. No money has moved. Please try again.");
  }
});
