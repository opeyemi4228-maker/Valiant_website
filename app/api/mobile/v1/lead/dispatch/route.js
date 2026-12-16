import { db } from "@/lib/db";
import { MAX_IMAGES, mediaBase, postView, readImage } from "@/lib/feed";
import { withLeader } from "@/lib/lead-api";
import { areaLabel, dispatchAudience, logLeader, seatTitle } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { overLimit, readJson, text } from "@/lib/submissions";

/**
 * POST /lead/dispatch { body, images, pin }: a field report: what the leader
 * did on the ground. It goes into the feed of every member in their area,
 * labelled with their title, and into their activity log on the dashboard.
 * The National Coordinator's reaches everyone; a Ward Secretary's, their ward.
 */
export const POST = withLeader(async (request, member, leader) => {
  if (await overLimit(`dispatch:${member.id}`, { limit: 10, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "You've sent several field reports this hour. Please wait a little.");
  }
  const body = await readJson(request, (MAX_IMAGES + 1) * 640 * 1024);
  if (!body) return fail(400, "That report couldn't be read. Please try again.");
  const words = text(body.body, 2000);
  const images = (Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : []).map(readImage);
  if (images.some((i) => !i)) return fail(413, "One of the photos is too large. Each must be under 450 KB.");
  if (words.length < 10) return fail(422, "Describe what you did, in a sentence or two.", { errors: { body: "Write at least a sentence." } });

  const { scope, key } = dispatchAudience(leader);
  const label = `${seatTitle(leader)} · ${areaLabel(leader)}`;
  const [post] = await db()`
    insert into posts (author_id, scope, scope_key, body, dispatch, pinned_at)
    values (${member.id}, ${scope}, ${key}, ${words}, ${label}, ${body.pin === true ? new Date() : null})
    returning id`;
  if (images.length) {
    try {
      await db().transaction(
        images.map((img, i) => db()`insert into post_media (post_id, position, mime, width, height, data)
          values (${post.id}, ${i}, ${img.mime}, ${img.width}, ${img.height}, ${img.data})`)
      );
    } catch (error) {
      await db()`delete from posts where id = ${post.id}`.catch(() => {});
      throw error;
    }
  }
  await logLeader(member.id, "dispatch", null, { post: String(post.id) });

  const [row] = await db()`
    select p.*, m.data->>'name' as author_name, m.data->>'ward' as author_ward, m.data->>'lga' as author_lga,
      m.data->>'state' as author_state, m.status as author_status, m.photo_id as author_photo,
      coalesce((select json_agg(json_build_object('id', pm.id, 'width', pm.width, 'height', pm.height) order by pm.position)
        from post_media pm where pm.post_id = p.id), '[]'::json) as media
    from posts p join members m on m.id = p.author_id where p.id = ${post.id}`;
  return reply({ post: postView(row, member.id, mediaBase(request)), audience: areaLabel(leader) }, 201);
}, "dispatch");
