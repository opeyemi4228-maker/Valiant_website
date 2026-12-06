import { scopeKey } from "@/lib/feed";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";

/** POST /stories/:id: marks a story seen by this member. */
export const POST = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That story has ended.");
  await db()`insert into story_views (story_id, member_id)
    select id, ${member.id} from stories where id = ${id} and author_id <> ${member.id}
      and lga_key = ${scopeKey(member, "lga")} and created_at > now() - interval '24 hours'
    on conflict do nothing`;
  return reply({ ok: true });
});

/** DELETE /stories/:id: the author takes their story down. */
export const DELETE = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That story has ended.");
  const rows = await db()`delete from stories where id = ${id} and author_id = ${member.id} returning id`;
  if (!rows.length) return fail(404, "That story has ended, or isn't yours.");
  return reply({ ok: true });
});
