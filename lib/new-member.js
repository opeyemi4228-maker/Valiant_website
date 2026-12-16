/**
 * Saving a new member from the app, shared by both ways in: straight from
 * POST /register while phone codes are off, or from POST /auth/verify once
 * the texted code proves the phone. Either way the member gets the same
 * record, email, password, confirmation email and inviter notice.
 */

import "server-only";
import { after } from "next/server";
import { db } from "@/lib/db";
import { sendEmailLink } from "@/lib/accounts";
import { fail } from "@/lib/mobile-api";
import { alertLeaders } from "@/lib/leaders";
import { DUPLICATE_ERRORS } from "@/lib/registration";
import { save } from "@/lib/submissions";

/** Returns { memberId } or { response } with the error to send back. */
export async function saveNewMember({ record, prefix, email = null, passwordHash = null }, request) {
  const saved = await save("members", record, { prefix, pad: 6 });
  if (saved?.duplicate) {
    const d = DUPLICATE_ERRORS[saved.duplicate];
    return { response: fail(409, d.error, { errors: d.errors, code: saved.duplicate === "phone" ? "phone_registered" : "nin_registered" }) };
  }
  if (!saved) return { response: fail(503, "We couldn't save your registration just now. Please try again shortly.") };

  const approved = saved.status === "verified";
  const [row] = await db()`select id from members where reference = ${saved.reference}`;
  const memberId = row.id;
  if (email || passwordHash) {
    try {
      await db()`update members set email = ${email}, password_hash = coalesce(${passwordHash}, password_hash) where id = ${memberId}`;
    } catch (error) {
      // Someone took the email since it was checked: keep the member, drop the email.
      if (error?.code !== "23505") throw error;
      email = null;
      await db()`update members set password_hash = coalesce(${passwordHash}, password_hash) where id = ${memberId}`;
    }
  }
  const origin = new URL(request.url).origin;
  after(async () => {
    if (email) await sendEmailLink(memberId, email, origin).catch(() => {});
    // The nearest leader is told, and asked to verify anyone their NIN didn't approve.
    const where = record.ward ? `${record.ward} Ward` : record.lga ? `${record.lga} LGA` : "your area";
    await alertLeaders({ id: memberId, data: record }, { body: `New Valiant in ${where}: ${record.name || "a new member"}. ${approved ? "Their NIN is confirmed. Tap to welcome them." : "Tap to review and verify them."}`, target: `lead-member:${memberId}`, job: "verify" });
  });
  return { memberId };
}
