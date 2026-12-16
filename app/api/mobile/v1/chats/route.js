import { callLine, peopleIn } from "@/lib/calls";
import { ensureCommunityThreads, placesOf } from "@/lib/chat";
import { db } from "@/lib/db";
import { reply, withMember } from "@/lib/mobile-api";

const ORDER = { pu: 0, ward: 1, lga: 2, state: 3 };

const preview = (last) =>
  last
    ? {
        body: last.deleted
          ? "Message deleted"
          : last.call
            ? callLine(last.call, last.from_me)
            : last.body || (last.audio ? "Voice note" : last.photo ? "Photo" : ""),
        photo: Boolean(last.photo) && !last.deleted,
        senderName: last.sender_name || null,
        fromMe: Boolean(last.from_me),
        at: new Date(last.at).toISOString(),
      }
    : null;

/** The member's chats, each with its last message, unread count, live huddle and (direct) the other member. */
const listRows = (member) => db()`
    select t.id, t.kind, t.level, t.place_key, t.last_message_at, cm.muted,
      (select json_build_object('body', x.body, 'at', x.created_at, 'deleted', x.deleted_at is not null,
          'photo', exists (select 1 from chat_media md where md.message_id = x.id and md.mime like 'image/%'),
          'audio', exists (select 1 from chat_media md where md.message_id = x.id and md.mime like 'audio/%'),
          'call', x.meta->'call',
          'sender_name', s.data->>'name', 'from_me', x.sender_id = ${member.id})
        from chat_messages x left join members s on s.id = x.sender_id
        where x.thread_id = t.id order by x.id desc limit 1) as last,
      -- Counted to 100 at most ("99+"): a big community chat never counts all its history.
      (select count(*)::int from (select 1 from chat_messages x where x.thread_id = t.id and x.deleted_at is null
        and x.created_at > coalesce(cm.last_read_at, 'epoch') and x.sender_id is distinct from ${member.id} limit 100) u) as unread,
      (select json_build_object('id', c.id, 'video', c.video, 'started_by', c.started_by)
        from calls c where t.kind = 'community' and c.thread_id = t.id and c.kind = 'huddle' and c.status = 'live' limit 1) as huddle,
      (select json_build_object('id', p.id, 'name', p.data->>'name', 'place', coalesce(p.data->>'ward', p.data->>'lga'), 'photo', p.photo_id)
        from chat_members o join members p on p.id = o.member_id
        where t.kind = 'direct' and o.thread_id = t.id and o.member_id <> ${member.id} limit 1) as peer
    from chat_members cm join chat_threads t on t.id = cm.thread_id
    where cm.member_id = ${member.id}`;

/**
 * GET /chats: the member's four community chats (closest first) and their
 * direct chats (newest first), each with its last message and unread count.
 */
export const GET = withMember(async (_request, member) => {
  const places = placesOf(member);
  let rows = await listRows(member);
  // Joining a place's chats is needed once (and after a move), not on every poll.
  const missing = places.some((p) => !rows.some((r) => r.kind === "community" && r.level === p.level && r.place_key === p.key));
  if (missing) {
    await ensureCommunityThreads(member);
    rows = await listRows(member);
  }
  // This phone has now received everything in its chats: the senders' second tick.
  // Only rows with something new are written, so an idle poll writes nothing.
  await db()`update chat_members cm set delivered_at = now() from chat_threads t
    where cm.member_id = ${member.id} and t.id = cm.thread_id and t.last_message_at is not null
      and (cm.delivered_at is null or cm.delivered_at < t.last_message_at)`;

  const communities = rows
    .filter((r) => r.kind === "community")
    .map((r) => ({ r, place: places.find((p) => p.level === r.level && p.key === r.place_key) }))
    .filter(({ place }) => place) // a member who moved has left their old places
    .sort((a, b) => ORDER[a.r.level] - ORDER[b.r.level])
    .map(({ r, place }) => ({ id: String(r.id), level: r.level, title: place.title, last: preview(r.last), unread: r.unread, muted: r.muted, huddle: r.huddle }));

  // "Huddle live, tap to join": only live huddles ask the call service how many are in.
  await Promise.all(
    communities.map(async (c) => {
      if (!c.huddle) return (c.huddle = null);
      const h = c.huddle;
      const people = await peopleIn({ id: h.id }, { cached: true });
      c.huddle = { callId: String(h.id), video: Boolean(h.video), startedBy: String(h.started_by ?? ""), people: people ?? 1 };
    })
  );

  const direct = rows
    .filter((r) => r.kind === "direct" && r.peer)
    .sort((a, b) => new Date(b.last_message_at ?? 0) - new Date(a.last_message_at ?? 0))
    .map((r) => ({
      id: String(r.id),
      peer: {
        id: String(r.peer.id),
        name: r.peer.name || "A Valiant",
        place: r.peer.place ? `${r.peer.place}` : "",
        photo: r.peer.photo ? `/api/mobile/v1/members/images/${r.peer.photo}` : null,
      },
      last: preview(r.last),
      unread: r.unread,
      muted: r.muted,
    }));

  return reply({ communities, direct, unread: [...communities, ...direct].reduce((n, c) => n + (c.muted ? 0 : c.unread), 0) });
});
