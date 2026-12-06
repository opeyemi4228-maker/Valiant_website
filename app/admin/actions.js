"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { stateNames } from "@/lib/geography";
import { isEmail } from "@/lib/submissions";
import { audit, authorize, currentAdmin, setPassword, signInWith, signOutCurrent, verifyPassword } from "@/lib/admin/auth";
import { reviewMember, setMessageHandled } from "@/lib/admin/data";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, hashPassword, temporaryPassword } from "@/lib/admin/password.mjs";
import { ROLES } from "@/lib/admin/roles";
import { closeMemberReport, moderatePost } from "@/lib/admin/moderation";
import { staffAppoint, staffEnd } from "@/lib/admin/leaders";

const DENIED = { error: "You don't have permission to do that." };
const refresh = () => revalidatePath("/admin", "layout");

/** Server actions are public endpoints: ids from the browser are checked, never trusted. */
const toId = (value) => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

function checkNewPassword(password, confirm) {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (password !== confirm) return "The two passwords don't match.";
  return null;
}

/* ── Signing in and out ─────────────────────────────────────────────────── */

export async function signIn(_state, formData) {
  const result = await signInWith(formData.get("email"), formData.get("password"));
  if (result.error) return { error: result.error, email: String(formData.get("email") ?? "") };
  redirect("/admin");
}

export async function signOut() {
  await signOutCurrent();
  redirect("/admin/login");
}

/** First sign-in: swap the temporary password for one of their own. */
export async function choosePassword(_state, formData) {
  const admin = await currentAdmin();
  if (!admin) redirect("/admin/login");
  // Only for a temporary password. Anyone else changes it from Your account,
  // which asks for the current one, so a stolen session can't take the account.
  if (!admin.mustChangePassword) redirect("/admin");
  const password = String(formData.get("password") ?? "");
  const problem = checkNewPassword(password, String(formData.get("confirm") ?? ""));
  if (problem) return { error: problem };
  await setPassword(admin.id, password, { keepSession: admin.sessionHash });
  audit(admin.id, "password.chosen");
  redirect("/admin");
}

/* ── Your account ───────────────────────────────────────────────────────── */

export async function changePassword(_state, formData) {
  const admin = await authorize();
  if (!admin) return DENIED;
  const [row] = await db()`select password_hash from admins where id = ${admin.id}`;
  const current = String(formData.get("current") ?? "");
  if (!row || current.length > MAX_PASSWORD_LENGTH || !(await verifyPassword(current, row.password_hash))) {
    return { error: "Your current password isn't right." };
  }
  const password = String(formData.get("password") ?? "");
  const problem = checkNewPassword(password, String(formData.get("confirm") ?? ""));
  if (problem) return { error: problem };
  await setPassword(admin.id, password, { keepSession: admin.sessionHash });
  audit(admin.id, "password.changed");
  refresh();
  return { ok: "Password changed. Your other devices have been signed out." };
}

export async function revokeSession(hash) {
  const admin = await authorize();
  if (!admin || typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash) || hash === admin.sessionHash) return DENIED;
  await db()`delete from admin_sessions where admin_id = ${admin.id} and token_hash = ${hash}`;
  audit(admin.id, "session.revoked");
  refresh();
  return { ok: true };
}

/* ── Members ────────────────────────────────────────────────────────────── */

export async function setMemberStatus(id, status, note = "") {
  const admin = await authorize("members.review");
  if (!admin) return DENIED;
  if (!["pending", "verified", "rejected"].includes(status)) return { error: "Unknown status." };
  const memberId = toId(id);
  if (!memberId) return { error: "That member no longer exists." };
  const cleanNote = String(note ?? "").trim().slice(0, 500);
  if (status === "rejected" && !cleanNote) return { error: "Say why, so the member's chapter can follow up." };
  const reference = await reviewMember(admin, memberId, status, cleanNote);
  if (!reference) return { error: "That member isn't in your area, or no longer exists." };
  audit(admin.id, `member.${status}`, reference, cleanNote ? { note: cleanNote } : {});
  refresh();
  return { ok: true };
}

/* ── Messages ───────────────────────────────────────────────────────────── */

export async function setHandled(id, handled) {
  const admin = await authorize("messages.view");
  if (!admin) return DENIED;
  const messageId = toId(id);
  if (!messageId || !(await setMessageHandled(admin, messageId, handled === true))) return { error: "That message no longer exists." };
  audit(admin.id, handled === true ? "message.handled" : "message.reopened", String(messageId));
  refresh();
  return { ok: true };
}

/* ── Moderation ─────────────────────────────────────────────────────────── */

export async function moderatePostAction(id, action) {
  const admin = await authorize("moderation.manage");
  if (!admin) return DENIED;
  const postId = toId(id);
  if (!postId || !["hide", "clear"].includes(action)) return { error: "That post no longer exists." };
  if (!(await moderatePost(admin, postId, action))) return { error: "That post isn't in your area, or no longer exists." };
  audit(admin.id, action === "hide" ? "post.hidden" : "post.cleared", String(postId));
  refresh();
  return { ok: true };
}

export async function closeMemberReportAction(id, outcome) {
  const admin = await authorize("moderation.manage");
  if (!admin) return DENIED;
  const reportId = toId(id);
  if (!reportId || !["actioned", "dismissed"].includes(outcome)) return { error: "That report no longer exists." };
  if (!(await closeMemberReport(admin, reportId, outcome))) return { error: "That report isn't in your area, or was already closed." };
  audit(admin.id, `member_report.${outcome}`, String(reportId));
  refresh();
  return { ok: true };
}

/* ── The team ───────────────────────────────────────────────────────────── */

function readRole(formData) {
  const role = String(formData.get("role") ?? "");
  const state = role === "coordinator" ? String(formData.get("state") ?? "") : null;
  if (!ROLES[role]) return { error: "Choose a role." };
  if (role === "coordinator" && !stateNames.includes(state)) return { error: "Choose the coordinator's state." };
  return { role, state };
}

async function otherActiveSuperAdmins(exceptId) {
  const [{ n }] = await db()`select count(*)::int as n from admins where role = 'super_admin' and active and id <> ${exceptId}`;
  return n;
}

export async function inviteAdmin(_state, formData) {
  const admin = await authorize("team.manage");
  if (!admin) return DENIED;
  const name = String(formData.get("name") ?? "").trim().slice(0, 100);
  const email = String(formData.get("email") ?? "").trim().toLowerCase().slice(0, 254);
  if (!name) return { error: "Enter their name." };
  if (!isEmail(email)) return { error: "Enter a valid email address." };
  const r = readRole(formData);
  if (r.error) return r;

  const password = temporaryPassword();
  const rows = await db()`
    insert into admins (email, name, role, state, password_hash, must_change_password)
    values (${email}, ${name}, ${r.role}, ${r.state}, ${await hashPassword(password)}, true)
    on conflict (email) do nothing returning id`;
  if (!rows.length) return { error: "Someone on the team already uses that email." };
  audit(admin.id, "team.invited", email, { role: r.role, state: r.state });
  refresh();
  return { ok: true, email, password, name };
}

export async function updateAdminRole(_state, formData) {
  const admin = await authorize("team.manage");
  if (!admin) return DENIED;
  const id = toId(formData.get("id"));
  if (!id) return { error: "That account no longer exists." };
  if (id === admin.id) return { error: "You can't change your own role. Ask another Super admin." };
  const r = readRole(formData);
  if (r.error) return r;
  const [target] = await db()`select role, email from admins where id = ${id}`;
  if (!target) return { error: "That account no longer exists." };
  await db()`update admins set role = ${r.role}, state = ${r.state} where id = ${id}`;
  // A change of powers takes effect at once: sign them out everywhere.
  await db()`delete from admin_sessions where admin_id = ${id}`;
  audit(admin.id, "team.role_changed", target.email, { from: target.role, to: r.role, state: r.state });
  refresh();
  return { ok: true };
}

export async function setAdminActive(rawId, active) {
  const admin = await authorize("team.manage");
  if (!admin) return DENIED;
  const id = toId(rawId);
  if (!id) return { error: "That account no longer exists." };
  active = active === true;
  if (id === admin.id) return { error: "You can't deactivate your own account." };
  const [target] = await db()`select role, email from admins where id = ${id}`;
  if (!target) return { error: "That account no longer exists." };
  if (!active && target.role === "super_admin" && (await otherActiveSuperAdmins(id)) === 0) {
    return { error: "There must always be at least one active Super admin." };
  }
  await db()`update admins set active = ${active} where id = ${id}`;
  if (!active) await db()`delete from admin_sessions where admin_id = ${id}`;
  audit(admin.id, active ? "team.reactivated" : "team.deactivated", target.email);
  refresh();
  return { ok: true };
}

export async function resetAdminPassword(rawId) {
  const admin = await authorize("team.manage");
  if (!admin) return DENIED;
  const id = toId(rawId);
  if (!id) return { error: "That account no longer exists." };
  if (id === admin.id) return { error: "Change your own password from Your account." };
  const [target] = await db()`select email, name from admins where id = ${id}`;
  if (!target) return { error: "That account no longer exists." };
  const password = temporaryPassword();
  await setPassword(id, password, { temporary: true });
  audit(admin.id, "team.password_reset", target.email);
  refresh();
  return { ok: true, email: target.email, name: target.name, password };
}

/* ── Leadership: the first appointments ────────────────────────────────── */

export async function appointLeader(_state, formData) {
  const admin = await authorize("leaders.manage");
  if (!admin) return DENIED;
  const result = await staffAppoint(admin, {
    who: formData.get("who"),
    level: String(formData.get("level") ?? ""),
    state: String(formData.get("state") ?? ""),
    verify: formData.get("verify") === "on",
  });
  if (result.ok) {
    audit(admin.id, "leaders.appointed", String(formData.get("who") ?? "").slice(0, 60), { level: formData.get("level"), state: formData.get("state") || null });
    refresh();
  }
  return result;
}

export async function endLeader(rawId) {
  const admin = await authorize("leaders.manage");
  if (!admin) return DENIED;
  const id = toId(rawId);
  if (!id) return { error: "That appointment no longer exists." };
  const result = await staffEnd(admin, id);
  if (result.ok) {
    audit(admin.id, "leaders.ended", String(id));
    refresh();
  }
  return result;
}
