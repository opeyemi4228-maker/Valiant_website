import { after } from "next/server";
import { callView, RING_SECONDS, sweep } from "@/lib/calls";
import { db } from "@/lib/db";
import { reply, withMember } from "@/lib/mobile-api";

/**
 * GET /calls/incoming: a direct call ringing for this member right now, or
 * null. The app asks every few seconds while it's open, so a call can ring
 * wherever the member is in the app.
 */
export const GET = withMember(async (_request, member) => {
  // Stale calls are left out below, so settling them can wait until after the reply.
  after(() => sweep({ now: false }).catch(() => {}));
  const [row] = await db()`
    select c.*, m.data->>'name' as starter_name
    from calls c
    join chat_members cm on cm.thread_id = c.thread_id and cm.member_id = ${member.id}
    left join members m on m.id = c.started_by
    where c.kind = 'direct' and c.status = 'ringing' and c.started_by <> ${member.id}
      and c.created_at > now() - make_interval(secs => ${RING_SECONDS})
      and not exists (select 1 from chat_blocks b where b.member_id = ${member.id} and b.blocked_id = c.started_by)
    order by c.created_at desc limit 1`;
  return reply({ call: row ? callView(row, member.id) : null });
});
