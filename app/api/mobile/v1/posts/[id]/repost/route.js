import { db } from "@/lib/db";
import { actorName, canReadPost, notify } from "@/lib/feed";
import { fail, reply, withMember } from "@/lib/mobile-api";

/**
 * POST /posts/:id/repost: toggles the member's repost in one statement, like
 * a like. A member can't repost their own post. Answers { reposts, reposted }.
 */
export const POST = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That post no longer exists.");
  if (!(await canReadPost(member, id))) return fail(404, "That post is not available to you.");
  const [post] = await db()`select author_id from posts where id = ${id}`;
  if (!post) return fail(404, "That post no longer exists.");
  if (String(post.author_id) === String(member.id)) return fail(422, "You can't repost your own post.");
  const [row] = await db()`
    with del as (
      delete from post_reposts where post_id = ${id} and member_id = ${member.id} returning 1
    ), ins as (
      insert into post_reposts (post_id, member_id)
      select ${id}, ${member.id} where not exists (select 1 from del)
        and exists (select 1 from posts where id = ${id} and hidden_at is null)
      on conflict do nothing returning 1
    )
    update posts set repost_count = greatest(0, repost_count + (select count(*) from ins) - (select count(*) from del))
    where id = ${id}
    returning repost_count, author_id, (select count(*) from ins) > 0 as reposted`;
  if (!row) return fail(404, "That post no longer exists.");
  if (row.reposted) {
    await notify(row.author_id, { type: "repost", actor: member, body: `${actorName(member)} reposted your post.`, target: `post:${id}` });
  }
  return reply({ reposts: row.repost_count, reposted: row.reposted });
});
