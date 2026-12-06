/**
 * The Leader console's API wrapper: a signed-in member who holds an active
 * appointment. Everything after this runs with the leader's own row, so a
 * Ward Captain can never reach beyond their ward, whatever the phone asks.
 */

import "server-only";
import { fail, withMember } from "@/lib/mobile-api";
import { leadershipOf } from "@/lib/leaders";

export function withLeader(handler) {
  return withMember(async (request, member, context) => {
    const leader = await leadershipOf(member.id);
    // A seat is held by a member in good standing: a rejected membership
    // closes the console even before someone ends the appointment.
    if (!leader || member.status === "rejected") return fail(403, "This part of the app is for the Movement's leaders.", { code: "not_leader" });
    return handler(request, member, leader, context);
  });
}

export const isId = (value) => /^\d{1,18}$/.test(String(value ?? ""));
