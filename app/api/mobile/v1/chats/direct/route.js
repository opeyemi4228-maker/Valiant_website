import { blocked, pairKey } from "@/lib/chat";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit, readJson } from "@/lib/submissions";

/**
 * POST /chats/direct { memberId }: opens (or reuses) a direct chat with any
 * Valiant. Safety comes from limits rather than distance: a daily cap on new
 * chats, blocking, reporting, and calls that open only after both sides have
 * written (see callUnlock). Answers the thread id.
 */
export const POST = withMember(async (request, member) => {
  if (member.status === "rejected") return fail(403, "Your membership was not approved, so you can't start chats.");
  const otherId = String((await readJson(request))?.memberId ?? "");
  if (!/^\d+$/.test(otherId) || otherId === String(member.id)) return fail(422, "Choose someone to message.");
  if (await overLimit(`dm-start:${member.id}`, { limit: 20, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "You've started a lot of chats this hour. Please wait a little.");
  }
  if (await overLimit(`dm-start-day:${member.id}`, { limit: 60, windowMs: 24 * 60 * 60 * 1000 })) {
    return fail(429, "You've started a lot of new chats today. Please continue tomorrow.");
  }
  const [other] = await db()`select id from members where id = ${otherId} and status <> 'rejected'`;
  if (!other) return fail(404, "That member couldn't be found.");
  if (await blocked(member.id, other.id)) return fail(403, "You can't message this member.");

  const key = pairKey(member.id, other.id);
  const [t] = await db()`
    with made as (
      insert into chat_threads (kind, pair_key) values ('direct', ${key})
      on conflict (pair_key) do nothing returning id
    ), thread as (
      select id from made union select id from chat_threads where pair_key = ${key}
    ), joined as (
      insert into chat_members (thread_id, member_id, last_read_at)
      select id, unnest(array[${member.id}::bigint, ${other.id}::bigint]), now() from thread
      on conflict do nothing
    )
    select id from thread`;
  return reply({ id: String(t.id) });
});
