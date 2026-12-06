import { db } from "@/lib/db";
import { MEDIA_HEADERS, withMember } from "@/lib/mobile-api";

/** GET /members/images/:id: a member's profile photo or cover, for signed-in members only. */
export const GET = withMember(async (_request, _member, context) => {
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const [row] = await db()`select mime, data from member_images where id = ${id}`;
  if (!row) return new Response("Not found", { status: 404 });
  // The id changes whenever the image does, so it can be cached by the phone for a long time.
  return new Response(Buffer.from(row.data, "base64"), {
    headers: { ...MEDIA_HEADERS, "Content-Type": row.mime, "Cache-Control": "private, max-age=31536000, immutable" },
  });
});
