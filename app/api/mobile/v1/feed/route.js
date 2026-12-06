import { db } from "@/lib/db";
import { audienceLabel, audiencesFor, MAX_IMAGES, mediaBase, postView, readable, readImage, scopeKey, selectPosts } from "@/lib/feed";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { scan } from "@/lib/moderation";
import { overLimit, readJson, text } from "@/lib/submissions";

const PAGE = 20;
const FILTERS = ["all", "local", "state", "nation", "mine", "photos", "saved", "liked"];


/**
 * GET /feed?filter=all|local|state|nation&before=<cursor>
 * Newest first, keyset-paged. Pinned posts lead the first page.
 */
export const GET = withMember(async (request, member) => {
  const url = new URL(request.url);
  const filter = FILTERS.includes(url.searchParams.get("filter")) ? url.searchParams.get("filter") : "all";
  const [beforeAt, beforeId] = (url.searchParams.get("before") || "").split("_");
  const cursor = beforeAt && /^\d+$/.test(beforeId ?? "") && !Number.isNaN(Date.parse(beforeAt)) ? { beforeAt, beforeId } : { beforeAt: null, beforeId: null };
  const own = filter === "mine" || filter === "photos" || filter === "saved" || filter === "liked";
  const { scopes, keys } = readable(member, own ? "all" : filter);
  const extra =
    filter === "saved" ? { saved: true }
    : filter === "liked" ? { liked: true }
    : own ? { author: member.id, media: filter === "photos", withReposts: filter === "mine" }
    : {};
  const base = mediaBase(request);

  const [pinned, rows] = await Promise.all([
    cursor.beforeAt || own ? [] : selectPosts({ me: member.id, scopes, keys, pinned: true, beforeAt: null, beforeId: null, limit: 3 }),
    selectPosts({ me: member.id, scopes, keys, pinned: own ? null : false, ...cursor, limit: PAGE + 1, ...extra }),
  ]);
  const page = rows.slice(0, PAGE);
  const last = page[page.length - 1];
  return reply({
    posts: [...pinned, ...page].map((r) => postView(r, member.id, base)),
    next: rows.length > PAGE && last ? `${new Date(last.created_at).toISOString()}_${last.id}` : null,
    audiences: audiencesFor(member),
  });
});

/** POST /feed { body, scope, images: [{ mime, data, width, height }] } */
export const POST = withMember(async (request, member) => {
  if (member.status === "rejected") return fail(403, "Your membership was not approved, so you can't post.");
  if (await overLimit(`post:${member.id}`, { limit: 12, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "You've posted a lot this hour. Please wait a little before posting again.");
  }
  const body = await readJson(request, (MAX_IMAGES + 1) * 640 * 1024);
  if (!body) return fail(400, "That post couldn't be read. Please try again.");

  const words = text(body.body, 2000);
  const scope = typeof body.scope === "string" ? body.scope : "ward";
  const key = scopeKey(member, scope);
  if (key === null) return fail(422, "Choose who can see this post.");
  const rawImages = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : [];
  const images = rawImages.map(readImage);
  if (images.some((i) => !i)) return fail(413, "One of the photos is too large. Each must be under 450 KB.");
  if (!words && !images.length) return fail(422, "Write something or add a photo.");

  const flags = scan(words);
  const [post] = await db()`
    insert into posts (author_id, scope, scope_key, body, flagged_at, flag_reasons)
    values (${member.id}, ${scope}, ${key}, ${words}, ${flags.length ? new Date() : null}, ${flags.length ? flags : null})
    returning id`;
  if (images.length) {
    try {
      await db().transaction(
        images.map((img, i) => db()`insert into post_media (post_id, position, mime, width, height, data)
          values (${post.id}, ${i}, ${img.mime}, ${img.width}, ${img.height}, ${img.data})`)
      );
    } catch (error) {
      // Never leave a post behind without the photos it was written around.
      await db()`delete from posts where id = ${post.id}`.catch(() => {});
      throw error;
    }
  }
  const { scopes, keys } = readable(member, "all");
  const [row] = await selectPosts({ me: member.id, scopes, keys, pinned: null, beforeAt: null, beforeId: null, limit: 1, ids: [post.id] });
  return reply({ post: postView(row, member.id, mediaBase(request)), audience: audienceLabel(member, scope) }, 201);
});
