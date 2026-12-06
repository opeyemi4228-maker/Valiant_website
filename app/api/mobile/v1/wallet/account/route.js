import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { MonnifyError, monnifyReady } from "@/lib/monnify";
import { accountFor, accountView, activateAccount, redact } from "@/lib/reserved-accounts";
import { ninFingerprint, normaliseNin, overLimit, readJson } from "@/lib/submissions";

/**
 * POST /wallet/account { number, consent: true }
 * opens the member's own account number with their NIN. A BVN is never asked for.
 * The number goes to Monnify and is never stored, logged or sent back.
 */
export const POST = withMember(async (request, member) => {
  if (!monnifyReady()) return fail(503, "Account numbers open soon.");
  const body = await readJson(request);
  if (body?.type !== undefined && body.type !== "nin") return fail(422, "Accounts are opened with your NIN.");
  const number = normaliseNin(body?.number);
  if (!number) return fail(422, "Your NIN is 11 digits. Please check it.", { errors: { number: "Enter all 11 digits." } });
  if (body?.consent !== true) return fail(422, "Agree to share your NIN with Monnify first.", { errors: { consent: "Please agree to continue." } });

  const current = await accountFor(member.id);
  if (current) return reply(accountView(current));
  if (await overLimit(`account:${member.id}`, { limit: 5, windowMs: 24 * 60 * 60 * 1000 })) {
    return fail(429, "Too many attempts today. Please try again tomorrow.");
  }
  const ninHash = ninFingerprint(number)?.ninHash;
  if (!ninHash) return fail(503, "NIN checks are unavailable just now. Please try again shortly.");
  if (member.nin_hash && ninHash !== member.nin_hash) return fail(422, "That isn't the NIN you registered with.", { errors: { number: "Use the NIN on your membership." } });
  const [other] = await db()`select 1 from members where nin_hash = ${ninHash} and id <> ${member.id}`;
  if (other) return fail(409, "That NIN belongs to another membership. If you think that's a mistake, contact us.", { errors: { number: "Already in use." } });
  try {
    return reply(accountView(await activateAccount(member, number)), 201);
  } catch (error) {
    console.error("[wallet] account activation failed:", redact(error.message));
    if (error instanceof MonnifyError && /\b(bvn|nin|kyc|identity)\b/i.test(error.message)) {
      return fail(422, "Monnify couldn't confirm that NIN. Check the number and try again.", { errors: { number: "Not confirmed." } });
    }
    return fail(503, "Your account couldn't be opened just now. Please try again shortly.");
  }
});
