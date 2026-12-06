import { resendChallenge } from "@/lib/member-auth";
import { fail, reply } from "@/lib/mobile-api";
import { clientIp, overLimit, readJson } from "@/lib/submissions";

/** A fresh code for a challenge in progress. */
export async function POST(request) {
  if (await overLimit(`app:resend:ip:${clientIp(request.headers)}`, { limit: 10, windowMs: 10 * 60 * 1000 })) {
    return fail(429, "Too many attempts. Please wait a few minutes and try again.");
  }
  const body = await readJson(request);
  const result = await resendChallenge(body?.challengeId);
  if (!result.ok) return fail(result.retryIn ? 429 : 422, result.error, { retryIn: result.retryIn ?? null });
  return reply({ ok: true, resendIn: 45 });
}
