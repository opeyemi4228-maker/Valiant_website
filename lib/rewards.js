/**
 * Invite and rewards, ported from the Valiant platform's ladder. A member's
 * reference is their invite code; whoever registers with it is theirs.
 *
 * Bonuses are paid on *verified* recruits only, so sign-ups that a
 * coordinator never confirms can't be turned into money. Each tier's bonus
 * is a ledger row with a fixed reference, so it can be paid only once.
 */

import "server-only";
import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { creditOnce, kobo } from "@/lib/wallet";

export const TIERS = [
  { key: "recruit", name: "Recruit", min: 0, bonus: 0 },
  { key: "mobilizer", name: "Mobilizer", min: 20, bonus: 5000 },
  { key: "organizer", name: "Organizer", min: 50, bonus: 15000 },
  { key: "vanguard", name: "Vanguard", min: 100, bonus: 40000 },
  { key: "champion", name: "Champion", min: 200, bonus: 100000 },
  { key: "legend", name: "Movement Legend", min: 1000, bonus: 500000 },
];

export const tierFor = (n) => TIERS.reduce((t, x) => (n >= x.min ? x : t), TIERS[0]);
export const nextTier = (n) => TIERS.find((t) => t.min > n) ?? null;

/** Recruit counts: everyone who used the code, and those who are verified. */
export async function recruitCounts(member) {
  const [r] = await db()`
    select count(*)::int as total, count(*) filter (where status = 'verified')::int as verified,
      count(*) filter (where received_at > date_trunc('month', now()))::int as this_month
    from members where data->>'referredBy' = ${member.reference ?? "-"}`;
  return r;
}

/** Pays any tier bonus the member has earned and not yet received. Safe to call on every visit. */
export async function payEarnedBonuses(member, verified) {
  const earned = TIERS.filter((t) => t.bonus > 0 && verified >= t.min);
  for (const t of earned) {
    const done = await creditOnce(member.id, {
      kind: "reward",
      amountKobo: kobo(t.bonus),
      reference: `tier_${t.key}_${member.id}`,
      detail: { tier: t.name, referrals: t.min },
    });
    if (done) {
      await notify(member.id, {
        type: "reward",
        body: `You reached ${t.name}. ₦${t.bonus.toLocaleString("en-NG")} is in your wallet.`,
        target: "wallet",
      });
    }
  }
}

/** Tells the inviter someone joined with their code. Runs after registration responds. */
export async function notifyReferral(code, newMemberName, newMemberId) {
  if (!code) return;
  try {
    const [inviter] = await db()`select id from members where reference = ${code}`;
    if (!inviter) return;
    const [{ n }] = await db()`select count(*)::int as n from members where data->>'referredBy' = ${code}`;
    const first = (newMemberName || "A new Valiant").trim().split(/\s+/)[0];
    await notify(inviter.id, {
      type: "referral",
      actor: newMemberId ? { id: newMemberId } : null,
      body: `${first} joined with your code. ${n} recruited!`,
      target: "rewards",
    });
  } catch (error) {
    console.error("[rewards] referral notice failed:", error.message);
  }
}
