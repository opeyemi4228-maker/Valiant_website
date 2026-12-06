/**
 * Re-checking the member's password before something that can't be undone:
 * sending money out of the wallet, or deleting the account. A session token
 * lives for months on the phone; this means a lost or borrowed phone, or a
 * leaked token, can't empty a wallet or erase a membership on its own.
 *
 * Members without a password (signed in only with texted codes) have nothing
 * to re-enter, so they pass; once they set one it is asked for.
 *
 * Answers null when the member may go ahead, or the Response to send.
 * A wrong password is a 403 with code "bad_password", never a 401, which the
 * app reads as "your session has ended" and would sign the member out.
 */

import "server-only";
import { MAX_PASSWORD_LENGTH, verifyPassword } from "@/lib/admin/password.mjs";
import { fail } from "@/lib/mobile-api";
import { overLimit } from "@/lib/submissions";

export async function confirmPassword(member, body, action) {
  if (!member.password_hash) return null;
  const password = typeof body?.password === "string" ? body.password.slice(0, MAX_PASSWORD_LENGTH) : "";
  if (!password) {
    return fail(403, `Enter your password to ${action}.`, { code: "password_required", errors: { password: "Enter your password." } });
  }
  if (await overLimit(`step-up:${member.id}`, { limit: 5, windowMs: 15 * 60 * 1000 })) {
    return fail(429, "Too many password attempts. Please wait 15 minutes and try again.");
  }
  if (!(await verifyPassword(password, member.password_hash))) {
    return fail(403, "That password isn't right.", { code: "bad_password", errors: { password: "Not right." } });
  }
  return null;
}
