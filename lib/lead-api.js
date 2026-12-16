/**
 * The Leader console's API wrapper: a signed-in member who holds an active
 * appointment. Everything after this runs with the leader's own row, so a
 * Ward Coordinator can never reach beyond their ward, whatever the phone asks.
 */

import "server-only";
import { fail, withMember } from "@/lib/mobile-api";
import { can, leadershipOf, seatTitle } from "@/lib/leaders";

/**
 * `perm`, when given, is the job the route belongs to (see PERMISSIONS in
 * lib/leaders): a Finance Director can't reach the member register, a
 * Secretary can't appoint.
 */
export function withLeader(handler, perm = null) {
  return withMember(async (request, member, context) => {
    const leader = await leadershipOf(member.id);
    // A seat is held by a member in good standing: a rejected membership
    // closes the console even before someone ends the appointment.
    if (!leader || member.status === "rejected") return fail(403, "This part of the app is for the Movement's leaders.", { code: "not_leader" });
    if (perm && !can(leader, perm)) {
      return fail(403, `That isn't part of the ${seatTitle(leader)}'s work.`, { code: "not_your_job" });
    }
    return handler(request, member, leader, context);
  });
}

export const isId = (value) => /^\d{1,18}$/.test(String(value ?? ""));
