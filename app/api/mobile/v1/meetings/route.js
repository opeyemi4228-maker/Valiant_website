import { leadershipOf } from "@/lib/leaders";
import { isInvited, meetingView, selectMeetings } from "@/lib/meetings";
import { reply, withMember } from "@/lib/mobile-api";

/** GET /meetings: upcoming gatherings (and, for leaders, meetings) the member is invited to. */
export const GET = withMember(async (_request, member) => {
  const seat = await leadershipOf(member.id);
  const rows = await selectMeetings({ member, seat, limit: 100 });
  const mine = rows
    .filter((r) => isInvited(member, seat, r))
    .map((r) => meetingView(r, { seat, memberId: member.id }))
    .filter((m) => m.status === "upcoming" || m.status === "live")
    .sort((x, y) => x.startsAt.localeCompare(y.startsAt));
  return reply({ meetings: mine });
});
