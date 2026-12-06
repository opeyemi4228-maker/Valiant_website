import { db } from "@/lib/db";
import { reply, withMember } from "@/lib/mobile-api";

/** GET /notifications: the latest fifty, newest first, with the unread count for the bell. */
export const GET = withMember(async (_request, member) => {
  const rows = await db()`
    select n.*, m.data->>'name' as actor_name from notifications n
    left join members m on m.id = n.actor_id
    where n.member_id = ${member.id}
    order by n.created_at desc limit 50`;
  return reply({
    unread: rows.filter((r) => !r.read_at).length,
    notifications: rows.map((r) => ({
      id: String(r.id),
      type: r.type,
      body: r.body,
      actorName: r.actor_name || null,
      target: r.target,
      read: Boolean(r.read_at),
      createdAt: new Date(r.created_at).toISOString(),
    })),
  });
});

/** POST /notifications: marks everything read ("Mark all read"). */
export const POST = withMember(async (_request, member) => {
  await db()`update notifications set read_at = now() where member_id = ${member.id} and read_at is null`;
  return reply({ ok: true });
});
