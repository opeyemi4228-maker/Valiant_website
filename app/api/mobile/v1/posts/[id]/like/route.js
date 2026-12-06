import { canReadPost } from "@/lib/feed";
import { db } from "@/lib/db";
import { actorName, notify } from "@/lib/feed";
import { fail, reply, withMember } from "@/lib/mobile-api";

/**
 * POST /posts/:id/like: toggles the member's like in one statement, so a
 * double tap can never count twice. Answers the new count and state.
 */
export const POST = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That post no longer exists.");
  if (!(await canReadPost(member, id))) return fail(404, "That post is not available to you.");
  const [row] = await db()`
    with del as (
      delete from post_likes where post_id = ${id} and member_id = ${member.id} returning 1
    ), ins as (
      insert into post_likes (post_id, member_id)
      select ${id}, ${member.id} where not exists (select 1 from del)
        and exists (select 1 from posts where id = ${id} and hidden_at is null)
      on conflict do nothing returning 1
    )
    update posts set like_count = greatest(0, like_count + (select count(*) from ins) - (select count(*) from del))
    where id = ${id}
    returning like_count, author_id, (select count(*) from ins) > 0 as liked`;
  if (!row) return fail(404, "That post no longer exists.");
  if (row.liked) {
    await notify(row.author_id, { type: "like", actor: member, body: `${actorName(member)} liked your post.`, target: `post:${id}` });
  }
  return reply({ likes: row.like_count, liked: row.liked });
});
