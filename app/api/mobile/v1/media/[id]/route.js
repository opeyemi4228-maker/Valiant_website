import { MEDIA_HEADERS, withMember } from "@/lib/mobile-api";
import { canReadPost } from "@/lib/feed";
import { db } from "@/lib/db";

/** GET /media/:id: authenticated photo access within the post audience. */
export const GET = withMember(async (_request, member, context) => {
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const [row] = await db()`
    select pm.mime, pm.data, pm.post_id from post_media pm join posts p on p.id = pm.post_id
    where pm.id = ${id} and p.hidden_at is null`;
  if (!row || !(await canReadPost(member, row.post_id))) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(row.data, "base64"), {
    headers: { ...MEDIA_HEADERS, "Content-Type": row.mime, "Cache-Control": "private, no-store" },
  });
});
