import { db } from "@/lib/db";
import { phoneCodesOn, RESEND_AFTER_SECONDS, startChallenge } from "@/lib/member-auth";
import { fail, maskPhone, reply } from "@/lib/mobile-api";
import { clientIp, normalisePhone, overLimits, readJson } from "@/lib/submissions";

/**
 * Signing in with a phone number. Works for every member, whether they
 * registered on the website or in the app: a code goes to that number.
 */
export async function POST(request) {
  const body = await readJson(request);
  const phone = normalisePhone(body?.phone);
  if (!phone) return fail(422, "Enter a valid phone number, e.g. 0803 123 4567.", { errors: { phone: "Check this number." } });

  const [ipOver, phoneOver] = await overLimits(
    [
      [`app:signin:ip:${clientIp(request.headers)}`, 15],
      [`app:signin:phone:${phone}`, 4],
    ],
    10 * 60 * 1000
  );
  if (ipOver || phoneOver) return fail(429, "Too many attempts. Please wait a few minutes and try again.");

  const [member] = await db()`select id, status, password_hash is not null as has_password from members where phone = ${phone}`;
  if (!member) {
    return fail(404, "No member is registered with this number yet.", { code: "not_registered" });
  }
  if (member.status === "rejected") {
    return fail(403, "This membership was not approved. Please contact the Movement.", { code: "rejected" });
  }

  // A member with a password may use it instead; the app asks first.
  if ((body?.method === "password" || !phoneCodesOn()) && member.has_password) {
    return reply({ method: "password", phoneMasked: maskPhone(phone) });
  }
  // No texted codes yet, and no password to fall back on (members who joined
  // on the website before passwords existed): the office sets one up for them.
  if (!phoneCodesOn()) {
    return fail(409, "This number has no password yet. Contact the Movement and we'll set one up for you.", { code: "no_password" });
  }

  const challenge = await startChallenge({ purpose: "signin", phone, memberId: member.id });
  if (!challenge) return fail(503, "We couldn't send your code just now. Please try again shortly.");

  return reply({
    method: "code",
    challengeId: challenge.id,
    phoneMasked: maskPhone(phone),
    resendIn: RESEND_AFTER_SECONDS,
    hasPassword: member.has_password,
  });
}
