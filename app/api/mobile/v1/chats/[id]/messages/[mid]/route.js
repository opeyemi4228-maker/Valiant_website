import { threadFor } from "@/lib/chat";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";

/** DELETE /chats/:id/messages/:mid: the sender removes their own message for everyone. */
export const DELETE = withMember(async (_request, member, context) => {
  const { id, mid } = await context.params;
  const thread = await threadFor(member, id);
  if (!thread || !/^\d+$/.test(mid)) return fail(404, "That message no longer exists.");
  const rows = await db()`
    update chat_messages set deleted_at = now(), body = '', updated_at = now()
    where id = ${mid} and thread_id = ${thread.id} and sender_id = ${member.id} and deleted_at is null
    returning id`;
  if (!rows.length) return fail(404, "That message no longer exists, or isn't yours.");
  await db()`delete from chat_media where message_id = ${mid}`;
  return reply({ ok: true });
});
