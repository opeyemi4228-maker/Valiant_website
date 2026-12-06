import { canReadPost } from "@/lib/feed";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { readJson, text } from "@/lib/submissions";

/**
 * POST /posts/:id/report { reason }: flags a post for the coordinators'
 * review. Three separate reports hide it until a coordinator looks.
 */
export const POST = withMember(async (request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That post no longer exists.");
  if (!(await canReadPost(member, id))) return fail(404, "That post is not available to you.");
  const reason = text((await readJson(request))?.reason, 200) || null;
  const [row] = await db()`
    with ins as (
      insert into post_reports (post_id, member_id, reason)
      select id, ${member.id}, ${reason} from posts where id = ${id}
      on conflict do nothing returning post_id
    )
    update posts set
      flagged_at = coalesce(flagged_at, now()),
      hidden_at = case when (select count(*) from post_reports where post_id = ${id}) + (select count(*) from ins) >= 3 then coalesce(hidden_at, now()) else hidden_at end
    where id = ${id}
    returning id`;
  if (!row) return fail(404, "That post no longer exists.");
  return reply({ ok: true });
});
