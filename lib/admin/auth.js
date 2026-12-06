/**
 * Admin sign-in. Each member of staff has their own account in the `admins`
 * table; signing in creates a row in `admin_sessions`, and the browser keeps
 * only a random token whose SHA-256 is that row's key. Sessions can therefore
 * be listed and revoked, and a leaked database can't be replayed as cookies.
 *
 * Layouts check the session for display, but every server action and route
 * handler calls `authorize` itself: a layout check alone doesn't protect them.
 */

import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { clientIp, overLimits } from "@/lib/submissions";
import { MAX_PASSWORD_LENGTH, hashPassword, verifyPassword } from "@/lib/admin/password.mjs";
import { can } from "@/lib/admin/roles";

const COOKIE = process.env.NODE_ENV === "production" ? "__Host-vm_session" : "vm_session";
const TTL_HOURS = 12;
/** A session nobody has used for this long ends, even inside its twelve hours. */
const IDLE_HOURS = 2;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

// Compared against when the email is unknown, so a miss takes as long as a hit.
let dummyHash;
const decoy = async () => (dummyHash ??= await hashPassword(randomBytes(16).toString("hex")));

/** Records an action once the response has gone, so nobody waits on the log. */
export function audit(adminId, action, target = null, detail = {}) {
  after(async () => {
    try {
      await db()`insert into audit_log (admin_id, action, target, detail) values (${adminId}, ${action}, ${target}, ${JSON.stringify(detail)}::jsonb)`;
    } catch (error) {
      console.error("[audit] could not record", action, error.message);
    }
  });
}

/** The signed-in admin for this request, or null. */
export const currentAdmin = cache(async () => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const hash = sha256(token);
  const [row] = await db()`
    select a.id, a.email, a.name, a.role, a.state, a.must_change_password, s.last_seen_at
    from admin_sessions s join admins a on a.id = s.admin_id
    where s.token_hash = ${hash} and s.expires_at > now() and a.active
      and s.last_seen_at > now() - make_interval(hours => ${IDLE_HOURS})`;
  if (!row) return null;
  // Note activity at most every ten minutes, to keep sign-ins cheap.
  if (Date.now() - new Date(row.last_seen_at).getTime() > 10 * 60 * 1000) {
    after(() => db()`update admin_sessions set last_seen_at = now() where token_hash = ${hash}`);
  }
  return {
    id: Number(row.id),
    email: row.email,
    name: row.name,
    role: row.role,
    state: row.state,
    mustChangePassword: row.must_change_password,
    sessionHash: hash,
  };
});

/** For pages: anyone not signed in goes to sign-in; anyone without `permission` goes home. */
export async function requireAdmin(permission) {
  const admin = await currentAdmin();
  if (!admin) redirect("/admin/login");
  if (admin.mustChangePassword) redirect("/admin/welcome");
  if (permission && !can(admin, permission)) redirect("/admin");
  return admin;
}

/** For actions and route handlers: returns the admin, or null if they may not do this. */
export async function authorize(permission) {
  const admin = await currentAdmin();
  if (!admin || admin.mustChangePassword) return null;
  return permission && !can(admin, permission) ? null : admin;
}

export async function signInWith(email, password) {
  const address = String(email ?? "").trim().toLowerCase().slice(0, 254);
  const secret = String(password ?? "");
  const ip = clientIp(await headers());
  const [limits, [admin]] = await Promise.all([
    overLimits(
      [
        [`login:ip:${ip}`, 20],
        [`login:email:${address}`, 6],
      ],
      15 * 60 * 1000
    ),
    db()`select id, password_hash, active from admins where email = ${address}`,
  ]);
  if (limits.some(Boolean)) return { error: "Too many attempts. Wait fifteen minutes and try again." };

  const ok = secret.length <= MAX_PASSWORD_LENGTH && (await verifyPassword(secret, admin?.password_hash ?? (await decoy())));
  if (!admin || !ok || !admin.active) {
    if (admin) audit(Number(admin.id), admin.active ? "signin.failed" : "signin.blocked_inactive");
    return { error: "That email and password don't match an active account." };
  }

  await createSession(Number(admin.id), ip);
  audit(Number(admin.id), "signin");
  return { ok: true };
}

async function createSession(adminId, ip) {
  const token = randomBytes(32).toString("base64url");
  const agent = (await headers()).get("user-agent")?.slice(0, 300) ?? null;
  // One round trip: the new session, last sign-in time, and a sweep of this admin's expired sessions.
  await db()`
    with s as (
      insert into admin_sessions (token_hash, admin_id, expires_at, user_agent, ip)
      values (${sha256(token)}, ${adminId}, now() + make_interval(hours => ${TTL_HOURS}), ${agent}, ${ip})
    ), l as (update admins set last_login_at = now() where id = ${adminId})
    delete from admin_sessions where admin_id = ${adminId} and expires_at < now()`;
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: TTL_HOURS * 60 * 60,
  });
}

export async function signOutCurrent() {
  const admin = await currentAdmin();
  if (admin) {
    await db()`delete from admin_sessions where token_hash = ${admin.sessionHash}`;
    audit(admin.id, "signout");
  }
  (await cookies()).delete(COOKIE);
}

/** Sets a new password; signs the admin out everywhere except, optionally, this session. */
export async function setPassword(adminId, password, { keepSession = null, temporary = false } = {}) {
  const hash = await hashPassword(password);
  await db()`
    with u as (update admins set password_hash = ${hash}, must_change_password = ${temporary} where id = ${adminId})
    delete from admin_sessions where admin_id = ${adminId} and token_hash is distinct from ${keepSession}`;
}

export { verifyPassword };
