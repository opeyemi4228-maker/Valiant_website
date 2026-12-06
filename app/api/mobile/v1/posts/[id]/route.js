import { db } from "@/lib/db";
import { mediaBase, postView, readable, selectPosts } from "@/lib/feed";
import { fail, reply, withMember } from "@/lib/mobile-api";

/** GET /posts/:id: one post, if it's written to an audience this member belongs to. */
export const GET = withMember(async (request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That post no longer exists.");
  const { scopes, keys } = readable(member, "all");
  const [row] = await selectPosts({ me: member.id, scopes, keys, pinned: null, beforeAt: null, beforeId: null, limit: 1, ids: [id] });
  if (!row) return fail(404, "That post no longer exists, or isn't shared with your area.");
  return reply({ post: postView(row, member.id, mediaBase(request)) });
});

/** DELETE /posts/:id: a member removes their own post, with its photos, likes and comments. */
export const DELETE = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That post no longer exists.");
  const rows = await db()`delete from posts where id = ${id} and author_id = ${member.id} returning id`;
  if (!rows.length) return fail(404, "That post no longer exists, or isn't yours.");
  return reply({ ok: true });
});
