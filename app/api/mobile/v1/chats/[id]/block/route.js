import { threadFor } from "@/lib/chat";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";

/** POST /chats/:id/block: in a direct chat, blocks the other member. DELETE unblocks. */
export const POST = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  const thread = await threadFor(member, id);
  if (!thread || thread.kind !== "direct") return fail(404, "You can only block someone from a direct chat.");
  await db()`insert into chat_blocks (member_id, blocked_id) values (${member.id}, ${thread.peer.id}) on conflict do nothing`;
  return reply({ ok: true });
});

export const DELETE = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  const thread = await threadFor(member, id);
  if (!thread || thread.kind !== "direct") return fail(404, "That chat isn't available.");
  await db()`delete from chat_blocks where member_id = ${member.id} and blocked_id = ${thread.peer.id}`;
  return reply({ ok: true });
});
