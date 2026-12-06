import { notify } from "@/lib/feed";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit } from "@/lib/submissions";
import { duesStreak, naira, payDues, periodLabel, wardTreasury } from "@/lib/wallet";

/**
 * POST /wallet/dues: pays this month's dues from the wallet. Once a month,
 * never twice. Answers a receipt with the split and the ward's treasury.
 */
export const POST = withMember(async (_request, member) => {
  if (await overLimit(`dues:${member.id}`, { limit: 10, windowMs: 10 * 60 * 1000 })) {
    return fail(429, "Please wait a moment before trying again.");
  }
  const r = await payDues(member);
  if (r.status === "free") return fail(422, "Your membership category has no monthly dues.");
  if (r.status === "already") return fail(409, `${periodLabel(r.period)} dues are already paid. Thank you.`, { code: "already_paid" });
  if (r.status === "short") {
    return fail(402, `Your wallet needs ₦${naira(r.amount).toLocaleString("en-NG")} to pay dues. Add money first.`, { code: "insufficient" });
  }
  const [streak, ward] = await Promise.all([duesStreak(member.id), wardTreasury(member)]);
  await notify(member.id, { type: "dues", body: `${periodLabel(r.period)} dues paid. Thank you for keeping the Movement strong.`, target: "wallet" });
  return reply({
    receipt: {
      reference: r.reference,
      period: r.period,
      label: periodLabel(r.period),
      amount: naira(r.amount),
      shares: Object.fromEntries(Object.entries(r.shares).map(([k, v]) => [k, naira(v)])),
      balance: naira(r.balance),
      streak,
      ward: ward ? { name: member.data?.ward ? `${member.data.ward} Ward` : "Your ward", treasury: ward.balance, members: ward.members } : null,
      paidAt: new Date().toISOString(),
    },
  });
});
