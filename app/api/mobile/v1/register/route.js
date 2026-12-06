import { db } from "@/lib/db";
import { inviterReference, readAccountFields } from "@/lib/accounts";
import { createSession, phoneCodesOn, RESEND_AFTER_SECONDS, startChallenge } from "@/lib/member-auth";
import { communitiesFor, fail, maskPhone, memberView, reply } from "@/lib/mobile-api";
import { saveNewMember } from "@/lib/new-member";
import { checkNin } from "@/lib/nin-check";
import { DUPLICATE_ERRORS, recordOf, referencePrefix, validateRegistration } from "@/lib/registration";
import { clientIp, overLimits, readJson } from "@/lib/submissions";

/**
 * Registering in the app. The details are checked by the same rules as the
 * website's Join form. With phone codes on (PHONE_CODES=on), they are held,
 * unsaved, until the member confirms the code sent to their phone (POST
 * auth/verify), so nobody becomes a member on a number they don't own. With
 * codes off (the default until SMS is set up), a password is required and the
 * member is saved and signed in at once: the reply is a session, not a
 * challenge.
 */
export async function POST(request) {
  const body = await readJson(request);
  if (!body) return fail(400, "We could not read that registration.");

  const [checked, account] = await Promise.all([
    validateRegistration({ ...body, mode: "nin" }, { source: "app" }),
    readAccountFields(body),
  ]);
  const accountErrors = account.errors;
  if (!checked.ok || Object.keys(accountErrors).length) {
    return fail(checked.ok ? 422 : checked.status, checked.ok ? "Please check the highlighted fields." : checked.error, {
      errors: { ...(checked.ok ? {} : checked.errors), ...accountErrors },
    });
  }
  const { member, fingerprint, nin, pass } = checked;
  member.category = account.category;
  // An invite code (VM-XXXXXX) or a reference both credit the same inviter.
  if (member.referredBy) {
    const ref = await inviterReference(member.referredBy);
    if (ref) member.referredBy = ref;
    else delete member.referredBy;
  }

  const [ipOver, phoneOver] = await overLimits(
    [
      [`app:register:ip:${clientIp(request.headers)}`, 10],
      [`app:register:phone:${member.phone}`, 3],
    ],
    10 * 60 * 1000
  );
  if (ipOver || phoneOver) return fail(429, "Too many attempts. Please wait a few minutes and try again.");

  // Already a member? Say so now, before an SMS is spent.
  const [taken] = await db()`
    select (select count(*) from members where phone = ${member.phone})::int as phone,
           (select count(*) from members where nin_hash = ${fingerprint?.ninHash ?? ""})::int as nin`;
  if (taken.nin) return fail(409, DUPLICATE_ERRORS.nin.error, { errors: DUPLICATE_ERRORS.nin.errors });
  if (taken.phone) return fail(409, DUPLICATE_ERRORS.phone.error, { errors: DUPLICATE_ERRORS.phone.errors, code: "phone_registered" });

  if (!phoneCodesOn() && !account.passwordHash) {
    return fail(422, "Choose a password to sign in with.", { errors: { password: "Choose a password to sign in with." } });
  }

  // Last, because each check is paid for.
  const confirmed = await checkNin({ nin, ninHash: fingerprint.ninHash, name: member.name, consent: body.ninConsent, pass });
  if (!confirmed.ok) return fail(confirmed.status, confirmed.error, { errors: confirmed.errors });
  Object.assign(member, confirmed.fields);

  // Until texted codes are switched on, the password is the member's key:
  // save them now and sign them straight in.
  if (!phoneCodesOn()) {
    const saved = await saveNewMember(
      { record: { ...recordOf(member), ...fingerprint }, prefix: referencePrefix(member), email: account.email, passwordHash: account.passwordHash },
      request
    );
    if (saved.response) return saved.response;
    const token = await createSession(saved.memberId, request);
    const [row] = await db()`select * from members where id = ${saved.memberId}`;
    return reply({ token, isNew: true, member: memberView(row), ...(await communitiesFor(row)) });
  }

  const challenge = await startChallenge({
    purpose: "register",
    phone: member.phone,
    payload: {
      record: { ...recordOf(member), ...fingerprint },
      prefix: referencePrefix(member),
      firstName: member.firstName,
      email: account.email,
      passwordHash: account.passwordHash,
    },
  });
  if (!challenge) return fail(503, "We couldn't send your code just now. Please try again shortly.");

  return reply({ challengeId: challenge.id, phoneMasked: maskPhone(member.phone), resendIn: RESEND_AFTER_SECONDS });
}
