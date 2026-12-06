import { sendEmailLink } from "@/lib/accounts";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit } from "@/lib/submissions";

/** POST /me/email/verify: sends the confirmation link again. */
export const POST = withMember(async (request, member) => {
  if (!member.email) return fail(422, "Add an email address first.");
  if (member.email_verified_at) return reply({ ok: true, already: true });
  if (await overLimit(`email-link:${member.id}`, { limit: 3, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "We've sent a few links already. Check your inbox and spam folder, or try again in an hour.");
  }
  const sent = await sendEmailLink(member.id, member.email, new URL(request.url).origin);
  if (!sent) return fail(503, "We couldn't send the email just now. Please try again shortly.");
  return reply({ ok: true });
});
