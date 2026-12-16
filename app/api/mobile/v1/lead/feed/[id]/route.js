import { db } from "@/lib/db";
import { isId, withLeader } from "@/lib/lead-api";
import { areaOf, logLeader } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { readJson } from "@/lib/submissions";

const ACTIONS = ["pin", "unpin", "hide", "unhide", "flag", "unflag"];

/**
 * POST /lead/feed/:id { action }: pin, hide or flag a post (and undo each).
 * Only for posts inside the leader's area, as in GET /lead/feed.
 */
export const POST = withLeader(async (request, member, leader, context) => {
  const { id } = await context.params;
  if (!isId(id)) return fail(404, "That post couldn't be found.");
  const body = await readJson(request);
  const action = ACTIONS.includes(body?.action) ? body.action : null;
  if (!action) return fail(422, "Choose what to do with the post.");
  const a = areaOf(leader);

  const [post] = await db()`
    update posts p set
      pinned_at = case when ${action} = 'pin' then now() when ${action} = 'unpin' then null else p.pinned_at end,
      hidden_at = case when ${action} = 'hide' then now() when ${action} = 'unhide' then null else p.hidden_at end,
      flagged_at = case when ${action} = 'flag' then coalesce(p.flagged_at, now()) when ${action} = 'unflag' then null else p.flagged_at end,
      flag_reasons = case when ${action} = 'flag' then coalesce(p.flag_reasons, array['leader']) when ${action} = 'unflag' then null else p.flag_reasons end
    from members m
    where p.id = ${id} and m.id = p.author_id
      and (${a.state}::text is null or (p.scope <> 'nation' and m.data->>'state' = ${a.state}))
      and (${a.lga}::text is null or (p.scope in ('lga', 'ward') and m.data->>'lga' = ${a.lga}))
      and (${a.wardCode}::text is null or (p.scope = 'ward' and p.scope_key = ${a.wardCode})) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
    returning p.id, p.pinned_at, p.hidden_at, p.flagged_at, p.author_id`;
  if (!post) return fail(404, "That post isn't in your area.");
  await logLeader(member.id, `post.${action}`, post.author_id, { post: String(post.id) });
  return reply({ id: String(post.id), pinned: Boolean(post.pinned_at), hidden: Boolean(post.hidden_at), flagged: Boolean(post.flagged_at) });
}, "moderate");
