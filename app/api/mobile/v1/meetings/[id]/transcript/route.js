import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { readJson } from "@/lib/submissions";

/**
 * POST /meetings/:id/transcript { lines: [{ id, text, at }] }: the sentences
 * this member said, as their phone heard them. Only someone who joined the
 * meeting's room can add lines, and only as themselves. A line sent twice is kept once.
 */
export const POST = withMember(async (request, member, context) => {
  const { id } = await context.params;
  if (!/^\d{1,18}$/.test(id)) return fail(404, "That meeting couldn't be found.");
  const [joined] = await db()`select 1 from meeting_rsvps where meeting_id = ${id} and member_id = ${member.id} and first_joined_at is not null`;
  if (!joined) return fail(403, "Join the meeting first.");
  const body = await readJson(request, 128 * 1024);
  const lines = (Array.isArray(body?.lines) ? body.lines.slice(0, 50) : [])
    .map((l) => ({
      ref: typeof l?.id === "string" ? `${member.id}:${l.id.slice(0, 40)}` : null,
      text: typeof l?.text === "string" ? l.text.trim().slice(0, 2000) : "",
      at: Number.isFinite(l?.at) && Math.abs(Date.now() - l.at) < 12 * 3600_000 ? new Date(l.at) : new Date(),
    }))
    .filter((l) => l.text && l.ref);
  if (!lines.length) return reply({ saved: 0 });
  const speaker = member.data?.name || "A Valiant";
  const rows = await db()`
    insert into meeting_transcript (meeting_id, member_id, speaker, body, line_ref, said_at)
    select ${id}, ${member.id}, ${speaker}, t.body, t.ref, t.at
    from unnest(${lines.map((l) => l.text)}::text[], ${lines.map((l) => l.ref)}::text[], ${lines.map((l) => l.at.toISOString())}::timestamptz[]) as t(body, ref, at)
    on conflict (meeting_id, line_ref) do nothing
    returning id`;
  return reply({ saved: rows.length });
});
