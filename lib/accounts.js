/**
 * Account details beyond the phone: an email to sign in with (confirmed by a
 * link), a password, the member's dues category, and invite codes.
 */

import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { db } from "@/lib/db";
import { hashPassword, MAX_PASSWORD_LENGTH } from "@/lib/admin/password.mjs";
import { isEmail, text } from "@/lib/submissions";
import { site } from "@/lib/site";

const sha256 = (v) => createHash("sha256").update(v).digest("hex");

/** Categories a member may choose for themselves. Honorary and institutional are set by staff. */
export const SELF_CATEGORIES = ["regular", "professional", "student", "diaspora"];

export const passwordProblem = (p) =>
  typeof p !== "string" || p.length < 8
    ? "Use at least 8 characters."
    : p.length > MAX_PASSWORD_LENGTH
      ? "That password is too long."
      : !/[A-Za-z]/.test(p) || !/\d/.test(p)
        ? "Use letters and at least one number."
        : null;

/**
 * Reads the optional email, password and category from a registration.
 * Returns { email, passwordHash, category, errors }.
 */
export async function readAccountFields(body) {
  const errors = {};
  const email = text(body.email, 254).toLowerCase() || null;
  if (email && !isEmail(email)) errors.email = "Enter a valid email address.";
  let passwordHash = null;
  if (body.password) {
    const problem = passwordProblem(body.password);
    if (problem) errors.password = problem;
    else passwordHash = await hashPassword(body.password);
  }
  if (email && !body.password) errors.password = "Choose a password to sign in with your email.";
  const category = SELF_CATEGORIES.includes(body.category) ? body.category : "regular";
  if (email && !errors.email) {
    const [taken] = await db()`select 1 from members where lower(email) = ${email}`;
    if (taken) errors.email = "This email is already registered. Sign in instead.";
  }
  return { email, passwordHash, category, errors };
}

/* ── Invite codes ────────────────────────────────────────────────────────── */

// No 0/O or 1/I, so a code read aloud over the phone can't be misheard.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const inviteLink = (code) => `${site.url}/register?ref=${encodeURIComponent(code)}`;

/** The member's VM-XXXXXX invite code, made the first time it's asked for. */
export async function inviteCodeFor(member) {
  if (member.invite_code) return member.invite_code;
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = "VM-" + Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    try {
      const [row] = await db()`update members set invite_code = ${code} where id = ${member.id} and invite_code is null returning invite_code`;
      if (row) return row.invite_code;
      const [again] = await db()`select invite_code from members where id = ${member.id}`;
      return again.invite_code;
    } catch (error) {
      if (error?.code !== "23505") throw error; // collision: try another
    }
  }
  throw new Error("Could not make an invite code.");
}

/**
 * The inviter's membership reference for a code someone typed: either a
 * VM-XXXXXX invite code or a reference itself. Recruits are always counted by
 * reference, so both kinds of code reach the same person.
 */
export async function inviterReference(code) {
  const c = text(code, 24).toUpperCase().replace(/[^A-Z0-9-]/g, "");
  if (!c) return null;
  const [row] = await db()`select reference from members where invite_code = ${c} or reference = ${c} limit 1`;
  return row?.reference ?? null;
}

/* ── Email confirmation ──────────────────────────────────────────────────── */

/** Sends (or, without RESEND_API_KEY in development, prints) a confirmation link. */
export async function sendEmailLink(memberId, email, origin) {
  const token = randomBytes(32).toString("base64url");
  await db()`insert into email_tokens (token_hash, member_id, email, expires_at)
    values (${sha256(token)}, ${memberId}, ${email}, now() + interval '3 days')`;
  const link = `${origin || site.url}/api/auth/email?token=${token}`;
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.NODE_ENV === "production") {
      console.error("[email] RESEND_API_KEY is not set; cannot send confirmation links.");
      return false;
    }
    console.log(`\n[email] DEV ONLY: confirm ${email} at ${link}\n`);
    return true;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM || "Valiant Movement <no-reply@valiants.me>",
        to: [email],
        subject: "Confirm your email for the Valiant app",
        text: `Welcome to the Valiant Movement.\n\nConfirm this email address so you can sign in with it:\n${link}\n\nThe link works for 3 days. If you didn't join, ignore this email.`,
        html: `<p>Welcome to the Valiant Movement.</p><p>Confirm this email address so you can sign in with it:</p><p><a href="${link}" style="background:#E8590C;color:#fff;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:700">Confirm my email</a></p><p style="color:#6E625C">The link works for 3 days. If you didn't join, ignore this email.</p>`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error("[email] Resend answered", res.status);
    return res.ok;
  } catch (error) {
    console.error("[email] could not reach Resend:", error.message);
    return false;
  }
}

/** Uses a confirmation link once. Returns true if the email is now confirmed. */
export async function confirmEmail(token) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return false;
  const [row] = await db()`
    update email_tokens set used_at = now()
    where token_hash = ${sha256(token)} and used_at is null and expires_at > now()
    returning member_id, email`;
  if (!row) return false;
  const [m] = await db()`update members set email_verified_at = now()
    where id = ${row.member_id} and lower(email) = lower(${row.email}) returning id`;
  return Boolean(m);
}
