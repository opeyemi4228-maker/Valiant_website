import { MEDIA_HEADERS, withMember } from "@/lib/mobile-api";
import { threadFor } from "@/lib/chat";
import { db } from "@/lib/db";

/**
 * GET /chats/media/:id: a photo or voice note sent in a chat. Requires the member bearer token and current thread access. Answers
 * byte ranges, which iPhones ask for when playing audio.
 */
export const GET = withMember(async (request, member, context) => {
  const { mid } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(mid)) return new Response("Not found", { status: 404 });
  const [row] = await db()`
    select md.mime, md.data, md.name, m.thread_id from chat_media md join chat_messages m on m.id = md.message_id
    where md.id = ${mid} and m.deleted_at is null`;
  if (!row || !(await threadFor(member, row.thread_id))) return new Response("Not found", { status: 404 });
  const bytes = Buffer.from(row.data, "base64");
  // Documents are always downloads, never rendered: a sent .html file must not run as our site.
  const headers = row.name
    ? {
        ...MEDIA_HEADERS,
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Accept-Ranges": "bytes",
      }
    : { ...MEDIA_HEADERS, "Content-Type": row.mime, "Cache-Control": "private, no-store", "Accept-Ranges": "bytes" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (range && (range[1] || range[2])) {
    const size = bytes.length;
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    start = Math.max(0, start);
    end = Math.min(end, size - 1);
    if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    return new Response(bytes.subarray(start, end + 1), {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new Response(bytes, { headers: { ...headers, "Content-Length": String(bytes.length) } });
});
