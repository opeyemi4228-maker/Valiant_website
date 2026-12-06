import { inviterReference, readAccountFields } from "@/lib/accounts";
import { db } from "@/lib/db";
import { checkNin } from "@/lib/nin-check";
import { DUPLICATE_ERRORS, recordOf, referencePrefix, validateRegistration } from "@/lib/registration";
import { json, rateLimited, readJson, save, text } from "@/lib/submissions";

/**
 * Joining from the website. The rules live in lib/registration.js and are
 * shared with the mobile app, which registers into the same `members` table.
 * A NIN is stored only as a keyed fingerprint and its last four digits.
 * The member also chooses a password, so they can sign in to the app with
 * their phone number at once, with or without texted codes.
 */
export async function POST(request) {
  if (await rateLimited(request)) {
    return json({ error: "Too many attempts. Please wait a few minutes and try again." }, 429);
  }

  const body = await readJson(request);
  if (!body) return json({ error: "We could not read that submission." }, 400);

  // Bots fill every field, including the one people never see.
  if (text(body.company)) return json({ ok: true, reference: "VM-PENDING", firstName: "friend" });

  const [checked, account] = await Promise.all([validateRegistration(body, { source: "website" }), readAccountFields({ password: body.password })]);
  const errors = { ...(checked.ok ? {} : checked.errors), ...account.errors };
  if (!account.passwordHash && !errors.password) errors.password = "Choose a password for the Valiant App.";
  if (!checked.ok && checked.status !== 422) return json({ error: checked.error, errors }, checked.status);
  if (Object.keys(errors).length) return json({ error: checked.ok ? "Please check the highlighted fields." : checked.error, errors }, 422);

  const { member, fingerprint, nin, pass } = checked;
  if (nin) {
    // Already a member? Say so now, before a paid NIN check is spent.
    const [taken] = await db()`
      select (select count(*) from members where phone = ${member.phone})::int as phone,
             (select count(*) from members where nin_hash = ${fingerprint.ninHash})::int as nin`;
    if (taken.nin) return json(DUPLICATE_ERRORS.nin, 409);
    if (taken.phone) return json(DUPLICATE_ERRORS.phone, 409);
    const confirmed = await checkNin({ nin, ninHash: fingerprint.ninHash, name: member.name, consent: body.ninConsent, pass });
    if (!confirmed.ok) return json({ error: confirmed.error, errors: confirmed.errors }, confirmed.status);
    Object.assign(member, confirmed.fields);
  }
  if (member.referredBy) {
    const ref = await inviterReference(member.referredBy);
    if (ref) member.referredBy = ref;
    else delete member.referredBy;
  }
  const result = await save("members", { ...recordOf(member), ...fingerprint }, { prefix: referencePrefix(member), pad: 6 });

  if (result?.duplicate) return json(DUPLICATE_ERRORS[result.duplicate], 409);
  if (!result) {
    return json({ error: "We couldn't save your registration just now. Please try again shortly." }, 503);
  }

  // The password goes on only after the member exists; a failure here leaves them able to ask the office.
  await db()`update members set password_hash = ${account.passwordHash} where reference = ${result.reference}`;

  // save() tells the inviter, after the response.
  return json({ ok: true, reference: result.reference, firstName: member.firstName, ninVerified: member.ninCheck?.status === "matched", approved: result.status === "verified" });
}
