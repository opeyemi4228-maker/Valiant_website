import { after } from "next/server";
import { db } from "@/lib/db";
import { readImage } from "@/lib/feed";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { scan } from "@/lib/moderation";
import { overLimit, readJson, text } from "@/lib/submissions";

const lgaKey = (member) => {
  const d = member.data ?? {};
  return d.state && d.lga ? `${d.state}|${d.lga}` : null;
};

/**
 * GET /stories: the last 24 hours of stories from Valiants in the member's
 * LGA, grouped by author: the member's own first, then unseen, then seen.
 */
export const GET = withMember(async (request, member) => {
  const key = lgaKey(member);
  if (!key) return reply({ authors: [] });
  // Now and then, clear out stories past their day, after the response.
  if (Math.random() < 0.05) after(() => db()`delete from stories where created_at < now() - interval '25 hours'`.catch(() => {}));
  const rows = await db()`
    select s.id, s.author_id, s.caption, s.width, s.height, s.media_id, s.created_at,
      m.data->>'name' as name, m.data->>'ward' as ward, m.status,
      exists (select 1 from story_views v where v.story_id = s.id and v.member_id = ${member.id}) as seen,
      (select count(*)::int from story_views v where v.story_id = s.id) as views
    from stories s join members m on m.id = s.author_id
    where s.lga_key = ${key} and s.created_at > now() - interval '24 hours'
    order by s.created_at asc
    limit 300`;
  const base = `${new URL(request.url).origin}/api/mobile/v1/stories/media`;
  const byAuthor = new Map();
  for (const r of rows) {
    const id = String(r.author_id);
    if (!byAuthor.has(id)) {
      byAuthor.set(id, {
        id,
        name: r.name || "A Valiant",
        place: r.ward ? `${r.ward} Ward` : "",
        verified: r.status === "verified",
        isMe: id === String(member.id),
        items: [],
      });
    }
    const isMe = id === String(member.id);
    byAuthor.get(id).items.push({
      id: String(r.id),
      url: `${base}/${r.media_id}`,
      caption: r.caption,
      width: r.width,
      height: r.height,
      seen: isMe || r.seen,
      views: isMe ? r.views : null,
      createdAt: new Date(r.created_at).toISOString(),
    });
  }
  const authors = [...byAuthor.values()].map((a) => ({ ...a, unseen: a.items.some((i) => !i.seen) }));
  authors.sort((a, b) => Number(b.isMe) - Number(a.isMe) || Number(b.unseen) - Number(a.unseen));
  return reply({ authors });
});

/** POST /stories { image, caption }: shares a story with the member's LGA for 24 hours. */
export const POST = withMember(async (request, member) => {
  if (member.status === "rejected") return fail(403, "Your membership was not approved, so you can't share stories.");
  const key = lgaKey(member);
  if (!key) return fail(422, "Your LGA isn't on file, so there's nobody to share this with yet.");
  if (await overLimit(`story:${member.id}`, { limit: 10, windowMs: 24 * 60 * 60 * 1000 })) {
    return fail(429, "That's ten stories today. Share more tomorrow.");
  }
  const body = await readJson(request, 640 * 1024);
  const img = readImage(body?.image);
  if (!img) return fail(413, "That photo couldn't be used. Please try another one.");
  const caption = text(body?.caption, 200);
  if (scan(caption).includes("threat")) return fail(422, "That caption can't be shared. Please keep it respectful.");
  const [row] = await db()`
    insert into stories (author_id, lga_key, caption, mime, width, height, data)
    values (${member.id}, ${key}, ${caption}, ${img.mime}, ${img.width}, ${img.height}, ${img.data})
    returning id`;
  return reply({ id: String(row.id) }, 201);
});
