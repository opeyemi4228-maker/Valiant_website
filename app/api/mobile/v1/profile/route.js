import { db } from "@/lib/db";
import { communitiesFor, fail, reply, withMember } from "@/lib/mobile-api";
import { readJson, text } from "@/lib/submissions";
import { naira } from "@/lib/wallet";

/** GET /profile: the numbers on the member's profile: posts, likes received, naira given, and their bio. */
export const GET = withMember(async (_request, member) => {
  const [r] = await db()`
    select
      (select count(*)::int from posts where author_id = ${member.id} and hidden_at is null) as posts,
      (select coalesce(sum(like_count), 0)::int from posts where author_id = ${member.id} and hidden_at is null) as likes,
      (select coalesce(sum(amount_kobo), 0)::bigint from dues_charges where member_id = ${member.id}) as given`;
  const { communities } = await communitiesFor(member);
  // "Given" is everything the member has put in: dues and gifts to causes.
  const [g] = await db()`select coalesce(sum(amount_kobo), 0)::bigint as gifts from cause_gifts where member_id = ${member.id}`;
  return reply({ posts: r.posts, likes: r.likes, given: naira(Number(r.given) + Number(g.gifts)), bio: member.data?.bio ?? "", communities });
});

/** POST /profile { bio }: the one line under the member's name. */
export const POST = withMember(async (request, member) => {
  const body = await readJson(request);
  if (!body) return fail(400, "That couldn't be read. Please try again.");
  const bio = text(body.bio, 160);
  await db()`update members set data = jsonb_set(data, '{bio}', to_jsonb(${bio}::text)) where id = ${member.id}`;
  return reply({ bio });
});
