import { MEDIA_HEADERS, withMember } from "@/lib/mobile-api";
import { scopeKey } from "@/lib/feed";
import { db } from "@/lib/db";

/**
 * GET /stories/media/:id: a story's photo, for its 24 hours only. The phone
 * may keep its copy for a day, so a story isn't fetched again each time it's
 * opened; "private" keeps it off shared caches.
 */
export const GET = withMember(async (_request, member, context) => {
  const { mid } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(mid)) return new Response("Not found", { status: 404 });
  const [row] = await db()`select mime, data from stories where media_id = ${mid} and lga_key = ${scopeKey(member, "lga")} and created_at > now() - interval '24 hours'`;
  if (!row) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(row.data, "base64"), {
    headers: { ...MEDIA_HEADERS, "Content-Type": row.mime, "Cache-Control": "private, max-age=86400" },
  });
});
