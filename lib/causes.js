/**
 * Causes members can back from their wallet. Every figure shown is the sum
 * of real gifts, written in the same statement that moves the money.
 */

import "server-only";
import { naira, placesForSplit } from "@/lib/wallet";

/** The causes a member can see: national ones, and any for their own state, LGA or ward. */
export function causeScopes(member) {
  const p = placesForSplit(member);
  const pairs = [["national", "NG"], ["state", p.state], ["lga", p.lga], ["ward", p.ward]].filter(([, k]) => k);
  return { levels: pairs.map(([l]) => l), keys: pairs.map(([, k]) => k) };
}

export const causeView = (r) => ({
  id: String(r.id),
  title: r.title,
  summary: r.summary,
  level: r.level,
  goal: naira(r.goal_kobo),
  raised: naira(r.raised_kobo),
  donors: r.donors,
  given: naira(r.given ?? 0),
  endsAt: r.ends_at ? new Date(r.ends_at).toISOString() : null,
});
