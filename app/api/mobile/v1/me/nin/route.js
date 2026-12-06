import { db } from "@/lib/db";
import { communitiesFor, fail, memberView, reply, withMember } from "@/lib/mobile-api";
import { checkNin, ninVerified } from "@/lib/nin-check";
import { premblyReady } from "@/lib/prembly";
import { DUPLICATE_ERRORS } from "@/lib/registration";
import { logNinApproval, ninApproves, ninFingerprint, normaliseNin, overLimit, readJson } from "@/lib/submissions";

/**
 * POST /me/nin { nin, consent: true }
 * Confirms the member's NIN with NIMC, for anyone who joined without one or
 * before it could be checked. A match approves a membership that is waiting;
 * it never overturns a coordinator's rejection. The NIN is never stored, logged or sent back.
 */
export const POST = withMember(async (request, member) => {
  if (ninVerified(member)) return reply({ member: memberView(member), ...(await communitiesFor(member)) });
  if (!premblyReady()) return fail(503, "NIN checks open soon.");
  const body = await readJson(request);
  const nin = normaliseNin(body?.nin);
  if (!nin) return fail(422, "Your NIN is 11 digits. Please check it.", { errors: { nin: "Enter all 11 digits." } });
  if (body.consent !== true) return fail(422, "Agree to your NIN being checked with NIMC first.", { errors: { consent: "Please agree to continue." } });
  const print = ninFingerprint(nin);
  if (!print) return fail(503, "NIN checks are unavailable just now.");
  if (await overLimit(`me-nin:${member.id}`, { limit: 5, windowMs: 24 * 60 * 60 * 1000 })) {
    return fail(429, "Too many attempts today. Please try again tomorrow.");
  }
  if (member.nin_hash && member.nin_hash !== print.ninHash) {
    return fail(422, "That isn't the NIN you registered with.", { errors: { nin: "Use the NIN on your membership." } });
  }
  const [other] = await db()`select 1 from members where nin_hash = ${print.ninHash} and id <> ${member.id}`;
  if (other) return fail(409, DUPLICATE_ERRORS.nin.error, { errors: DUPLICATE_ERRORS.nin.errors, code: "nin_registered" });

  const name = member.data?.name || "";
  const checked = await checkNin({ nin, ninHash: print.ninHash, name, consent: true });
  if (!checked.ok) return fail(checked.status, checked.error, { errors: checked.errors });
  if (checked.fields.ninCheck?.status !== "matched") return fail(503, "NIMC can't be reached just now. Please try again later.");

  const fields = { ...checked.fields, ninLast4: print.ninLast4 };
  const approves = await ninApproves(fields, print.ninHash);
  let row;
  try {
    // Only if the name that was checked is still the member's name.
    [row] = await db()`update members set nin_hash = ${print.ninHash}, data = data || ${JSON.stringify(fields)}::jsonb,
      reviewed_at = case when status = 'pending' and ${approves}::boolean then now() else reviewed_at end,
      status = case when status = 'pending' and ${approves}::boolean then 'verified' else status end
      where id = ${member.id} and coalesce(data->>'name', '') = ${name} and (nin_hash is null or nin_hash = ${print.ninHash}) returning *`;
  } catch (error) {
    if (error?.code === "23505") return fail(409, DUPLICATE_ERRORS.nin.error, { errors: DUPLICATE_ERRORS.nin.errors, code: "nin_registered" });
    throw error;
  }
  if (!row) return fail(409, "Your details changed while we were checking. Please try again.");
  if (approves && member.status === "pending" && row.status === "verified") {
    await logNinApproval(row.reference).catch((error) => console.error("[nin] approval not logged:", error.message));
  }
  return reply({ member: memberView(row), ...(await communitiesFor(row)) });
});
