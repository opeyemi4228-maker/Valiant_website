import { db } from "@/lib/db";
import { inviteCodeFor, inviteLink } from "@/lib/accounts";
import { reply, withMember } from "@/lib/mobile-api";
import { nextTier, payEarnedBonuses, recruitCounts, tierFor, TIERS } from "@/lib/rewards";

/**
 * GET /rewards: the member's invite code, how many joined with it, their
 * tier and the next one, and the people they brought in (first names and
 * wards only). Pays any earned tier bonus on the way.
 */
export const GET = withMember(async (_request, member) => {
  const counts = await recruitCounts(member);
  await payEarnedBonuses(member, counts.verified);
  const recent = await db()`
    select data->>'name' as name, data->>'ward' as ward, status, received_at from members
    where data->>'referredBy' = ${member.reference ?? "-"}
    order by received_at desc limit 20`;
  const code = await inviteCodeFor(member);
  const tier = tierFor(counts.verified);
  const next = nextTier(counts.verified);
  return reply({
    code,
    link: inviteLink(code),
    total: counts.total,
    verified: counts.verified,
    thisMonth: counts.this_month,
    tier: { key: tier.key, name: tier.name, min: tier.min, bonus: tier.bonus },
    next: next ? { key: next.key, name: next.name, min: next.min, bonus: next.bonus, toGo: next.min - counts.verified } : null,
    tiers: TIERS.map((t) => ({ key: t.key, name: t.name, min: t.min, bonus: t.bonus, reached: counts.verified >= t.min })),
    recruits: recent.map((r) => ({
      name: (r.name || "A Valiant").trim().split(/\s+/)[0],
      place: r.ward ? `${r.ward} Ward` : "",
      verified: r.status === "verified",
      joinedAt: new Date(r.received_at).toISOString(),
    })),
  });
});
