import { db } from "@/lib/db";
import { passwordProblem } from "@/lib/accounts";
import { MAX_PASSWORD_LENGTH, hashPassword, verifyPassword } from "@/lib/admin/password.mjs";
import { signedInByCodeRecently } from "@/lib/member-auth";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit, readJson, text } from "@/lib/submissions";

/**
 * Sets or changes the member's password. Changing one needs the current
 * password, unless this session signed in with a texted code in the last 15
 * minutes (a forgotten password). Either way it signs out every other device (a member changing their
 * password because it leaked must not leave the thief signed in). The app
 * may send { signOutOthers: false } to keep them.
 *
 * A wrong current password answers 403, not 401: the app treats 401 as
 * "this session is gone" and would sign the member out.
 */
export const POST = withMember(async (request, member) => {
  const body = await readJson(request);
  const next = typeof body?.password === "string" ? body.password : "";
  const problem = passwordProblem(next);
  if (problem) return fail(422, problem, { errors: { password: problem } });

  if (member.password_hash) {
    if (await overLimit(`password-change:${member.id}`, { limit: 6, windowMs: 15 * 60 * 1000 })) {
      return fail(429, "Too many attempts. Please wait 15 minutes and try again.");
    }
    const current = typeof body?.current === "string" ? body.current.slice(0, MAX_PASSWORD_LENGTH) : "";
    if (!current && !(await signedInByCodeRecently(member.token_hash))) {
      return fail(403, "Enter your current password. Forgot it? Sign in with a texted code, then set a new one within 15 minutes.", { code: "current_required", errors: { current: "Enter your current password." } });
    }
    if (current && !(await verifyPassword(current, member.password_hash))) {
      return fail(403, "Your current password isn't right.", { code: "bad_password", errors: { current: "Not right." } });
    }
  }

  await db()`update members set password_hash = ${await hashPassword(next)} where id = ${member.id}`;
  if (body?.signOutOthers !== false) {
    await db()`delete from member_sessions where member_id = ${member.id} and token_hash <> ${member.token_hash}`;
    // Signed out means no more of this member's messages or calls there either.
    await db()`delete from member_devices where member_id = ${member.id} and device <> ${text(body.device, 120)}`;
  }
  return reply({ ok: true });
});
