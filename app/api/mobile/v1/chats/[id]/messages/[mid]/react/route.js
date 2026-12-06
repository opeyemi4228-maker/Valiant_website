import { readEmoji, threadFor } from "@/lib/chat";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit, readJson } from "@/lib/submissions";

/**
 * POST /chats/:id/messages/:mid/react { emoji }: reacts to a message with
 * one emoji, replacing the member's earlier reaction. { emoji: null } takes
 * it back. Everyone in the chat sees it on their next poll.
 */
export const POST = withMember(async (request, member, context) => {
  const { id, mid } = await context.params;
  const thread = await threadFor(member, id);
  if (!thread || !/^\d+$/.test(mid)) return fail(404, "That message no longer exists.");
  if (await overLimit(`react:${member.id}`, { limit: 60, windowMs: 60 * 1000 })) return fail(429, "Please slow down a little.");
  const body = await readJson(request);
  if (!body) return fail(400, "That reaction couldn't be read.");
  const emoji = body.emoji === null ? null : readEmoji(body.emoji);
  if (body.emoji !== null && !emoji) return fail(422, "Choose an emoji.");
  const [msg] = await db()`select id from chat_messages where id = ${mid} and thread_id = ${thread.id} and deleted_at is null and meta is null`;
  if (!msg) return fail(404, "That message no longer exists.");
  await db().transaction([
    emoji
      ? db()`insert into chat_reactions (message_id, member_id, emoji) values (${mid}, ${member.id}, ${emoji})
          on conflict (message_id, member_id) do update set emoji = excluded.emoji, created_at = now()`
      : db()`delete from chat_reactions where message_id = ${mid} and member_id = ${member.id}`,
    db()`update chat_messages set updated_at = now() where id = ${mid}`,
  ]);
  return reply({ ok: true });
});
