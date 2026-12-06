import { canReadPost } from "@/lib/feed";
import { db } from "@/lib/db";
import { actorName, notify } from "@/lib/feed";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { scan } from "@/lib/moderation";
import { overLimit, readJson, text } from "@/lib/submissions";

const shape = (r, me) => ({
  id: String(r.id),
  author: { id: String(r.author_id), name: r.author_name || "A Valiant", isMe: String(r.author_id) === String(me) },
  body: r.body,
  createdAt: new Date(r.created_at).toISOString(),
});

/** GET /posts/:id/comments: oldest first, like a conversation. */
export const GET = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That post no longer exists.");
  if (!(await canReadPost(member, id))) return fail(404, "That post is not available to you.");
  const rows = await db()`
    select c.*, m.data->>'name' as author_name from post_comments c
    join members m on m.id = c.author_id
    where c.post_id = ${id} and c.hidden_at is null
    order by c.created_at asc limit 200`;
  return reply({ comments: rows.map((r) => shape(r, member.id)) });
});

/** POST /posts/:id/comments { body } */
export const POST = withMember(async (request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That post no longer exists.");
  if (!(await canReadPost(member, id))) return fail(404, "That post is not available to you.");
  if (member.status === "rejected") return fail(403, "Your membership was not approved, so you can't comment.");
  if (await overLimit(`comment:${member.id}`, { limit: 30, windowMs: 10 * 60 * 1000 })) {
    return fail(429, "You're commenting very fast. Please wait a moment.");
  }
  const body = text((await readJson(request))?.body, 1000);
  if (!body) return fail(422, "Write a comment first.");
  const hidden = scan(body).includes("threat") ? new Date() : null;

  const [row] = await db()`
    with post as (select id, author_id from posts where id = ${id} and hidden_at is null),
    ins as (
      insert into post_comments (post_id, author_id, body, hidden_at)
      select id, ${member.id}, ${body}, ${hidden} from post returning *
    ), bump as (
      update posts set comment_count = comment_count + 1 where id = (select post_id from ins) and ${hidden}::timestamptz is null
    )
    select ins.*, (select author_id from post) as post_author from ins`;
  if (!row) return fail(404, "That post no longer exists.");
  if (hidden) return fail(422, "That comment can't be posted. Please keep it respectful.");
  await notify(row.post_author, {
    type: "comment",
    actor: member,
    body: `${actorName(member)} commented: "${body.length > 80 ? body.slice(0, 77) + "…" : body}"`,
    target: `post:${id}`,
  });
  return reply({ comment: shape({ ...row, author_name: member.data?.name }, member.id) }, 201);
});
