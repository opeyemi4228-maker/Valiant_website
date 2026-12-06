import { createHttpClient } from "@ably/pubsub-server";
import { db } from "@/lib/db";
import { ensureCommunityThreads } from "@/lib/chat";
import { fail, reply, withMember } from "@/lib/mobile-api";

let rest = null;
const ably = () => (rest ??= createHttpClient({ key: process.env.ABLY_API_KEY }));

/**
 * GET /realtime/token: a signed Ably token request for this member, valid for
 * an hour. The Ably key stays on the server. The phone may:
 *   - listen on its own channel, member:<me>
 *   - publish to member:* (to ring someone or tell them of a new chat; the
 *     receiver confirms every ring with the API before it rings)
 *   - listen and publish on thread:<id> for each chat it belongs to now.
 * Ably stamps the member id as clientId on everything this phone sends.
 */
export const GET = withMember(async (_request, member) => {
  if (!process.env.ABLY_API_KEY) return fail(503, "Live updates are off.");
  await ensureCommunityThreads(member);
  const threads = await db()`select thread_id from chat_members where member_id = ${member.id} order by thread_id desc limit 400`;
  const me = String(member.id);
  const capability = {
    [`member:${me}`]: ["subscribe", "presence"],
    "member:*": ["publish"],
  };
  for (const t of threads) capability[`thread:${t.thread_id}`] = ["subscribe", "publish", "presence"];
  try {
    const tokenRequest = await ably().auth.createTokenRequest({ clientId: me, capability, ttl: 60 * 60 * 1000 });
    return reply({ tokenRequest });
  } catch (error) {
    console.error("[realtime] token request failed:", error.message);
    return fail(503, "Live updates are unavailable just now.");
  }
});
