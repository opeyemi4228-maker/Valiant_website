import { db } from "@/lib/db";
import { consumeChallenge, createSession, markCodeSignIn } from "@/lib/member-auth";
import { communitiesFor, fail, memberView, reply } from "@/lib/mobile-api";
import { saveNewMember } from "@/lib/new-member";
import { clientIp, overLimit, readJson } from "@/lib/submissions";

/**
 * Step two: the code. For a registration this is the moment the member is
 * saved; for a sign-in it opens a session. Either way the app gets a token
 * and everything it needs for the belonging screen in one reply.
 */
export async function POST(request) {
  if (await overLimit(`app:verify:ip:${clientIp(request.headers)}`, { limit: 30, windowMs: 10 * 60 * 1000 })) {
    return fail(429, "Too many attempts. Please wait a few minutes and try again.");
  }
  const body = await readJson(request);
  const result = await consumeChallenge(body?.challengeId, body?.code);
  if (result.error) return fail(422, result.error, { errors: { code: result.error } });
  const { challenge } = result;

  let memberId = challenge.member_id;
  let isNew = false;

  if (challenge.purpose === "register") {
    const saved = await saveNewMember(challenge.payload, request);
    if (saved.response) return saved.response;
    memberId = saved.memberId;
    isNew = true;
  }

  const token = await createSession(memberId, request);
  // This session may now set a new password without the old one (lib/member-auth.js).
  await markCodeSignIn(token);
  const [row] = await db()`select * from members where id = ${memberId}`;
  return reply({ token, isNew, member: memberView(row), ...(await communitiesFor(row)) });
}
