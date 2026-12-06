import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { MAX_PASSWORD_LENGTH, hashPassword, verifyPassword } from "@/lib/admin/password.mjs";
import { createSession } from "@/lib/member-auth";
import { communitiesFor, fail, memberView, reply } from "@/lib/mobile-api";
import { clientIp, isEmail, normalisePhone, overLimits, readJson } from "@/lib/submissions";

let decoyHash;
const decoy = async () => (decoyHash ??= await hashPassword(randomBytes(16).toString("hex")));

/** Signing in with a phone number and the password a member has set. */
export async function POST(request) {
  const body = await readJson(request);
  const email = typeof body?.email === "string" && isEmail(body.email.trim().toLowerCase()) ? body.email.trim().toLowerCase() : null;
  const phone = email ? null : normalisePhone(body?.phone);
  const who = email ?? phone;
  const password = typeof body?.password === "string" ? body.password : "";
  if (password.length > MAX_PASSWORD_LENGTH) return fail(422, "That password is too long.");
  if (!who || !password) return fail(422, "Enter your phone number or email, and your password.");

  const [ipOver, phoneOver] = await overLimits(
    [
      [`app:password:ip:${clientIp(request.headers)}`, 20],
      [`app:password:who:${who}`, 6],
    ],
    15 * 60 * 1000
  );
  if (ipOver || phoneOver) return fail(429, "Too many attempts. Please wait 15 minutes, or sign in with a code.");

  const [member] = email
    ? await db()`select id, status, password_hash from members where lower(email) = ${email}`
    : await db()`select id, status, password_hash from members where phone = ${phone}`;
  // A miss takes as long as a hit, so timing gives nothing away.
  const ok = await verifyPassword(password, member?.password_hash || (await decoy()));
  // Registered, but never set a password: point them to a texted code, which works for everyone.
  if (member && !member.password_hash && phone) {
    return fail(409, "This number has no password yet. Sign in with a code texted to it instead.", { code: "no_password" });
  }
  if (!member?.password_hash || !ok) return fail(401, email ? "That email and password don't match." : "That phone number and password don't match.");
  if (member.status === "rejected") return fail(403, "This membership was not approved. Please contact the Movement.");

  const token = await createSession(member.id, request);
  const [row] = await db()`select * from members where id = ${member.id}`;
  return reply({ token, isNew: false, member: memberView(row), ...(await communitiesFor(row)) });
}
