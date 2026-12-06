import { canReadPost, notify } from "@/lib/feed";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";

/** POST /posts/:id/save: toggles a private bookmark. Nobody else sees what a member saves. */
export const POST = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That post no longer exists.");
  if (!(await canReadPost(member, id))) return fail(404, "That post is not available to you.");
  const [row] = await db()`
    with del as (
      delete from post_saves where post_id = ${id} and member_id = ${member.id} returning 1
    ), ins as (
      insert into post_saves (post_id, member_id)
      select ${id}, ${member.id} where not exists (select 1 from del)
        and exists (select 1 from posts where id = ${id} and hidden_at is null)
      on conflict do nothing returning 1
    )
    select (select count(*) from ins) > 0 as saved, (select count(*) from del) > 0 as removed`;
  if (!row.saved && !row.removed) return fail(404, "That post no longer exists.");
  if (row.saved) {
    // The author learns their post was worth keeping, never who kept it.
    const [post] = await db()`select author_id from posts where id = ${id}`;
    if (post && String(post.author_id) !== String(member.id)) {
      await notify(post.author_id, { type: "bookmark", body: "Someone saved your post.", target: `post:${id}` });
    }
  }
  return reply({ saved: row.saved });
});
