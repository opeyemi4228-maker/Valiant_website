import { db } from "@/lib/db";
import { communitiesFor, fail, memberView, reply, withMember } from "@/lib/mobile-api";
import { ninVerified } from "@/lib/nin-check";
import { readUsername } from "@/lib/profile";
import { closeAccount } from "@/lib/reserved-accounts";
import { confirmPassword } from "@/lib/step-up";
import { readJson, text } from "@/lib/submissions";

/** The signed-in member, their four communities and the national count. */
export const GET = withMember(async (_request, member) => {
  return reply({ member: memberView(member), ...(await communitiesFor(member)) });
});

/** Only what this request changed, so a save never undoes another (such as a NIN check finishing meanwhile). */
const changed = (before, after) => Object.fromEntries(Object.entries(after).filter(([k, v]) => before?.[k] !== v));

/**
 * PATCH /me { name?, username?, occupation? }: the details a member may change
 * themselves. Place has its own route (POST /me/place); NIN and phone don't change.
 */
export const PATCH = withMember(async (request, member) => {
  const body = await readJson(request);
  if (!body) return fail(400, "We couldn't read that change.");
  const data = { ...(member.data ?? {}) };
  const errors = {};

  if (body.name !== undefined) {
    const name = text(body.name, 120).replace(/\s+/g, " ");
    if (name.split(" ").length < 2) errors.name = "Enter your first and last name.";
    // A name matched with NIMC can't then be swapped for someone else's.
    else if (name !== data.name && ninVerified(member)) errors.name = "Your name is confirmed with your NIN. Contact the Movement to correct it.";
    else Object.assign(data, { name, firstName: name.split(" ")[0] });
  }
  if (body.occupation !== undefined) {
    const occupation = text(body.occupation, 80);
    if (!occupation) errors.occupation = "Enter your occupation.";
    else data.occupation = occupation;
  }
  let username = member.username ?? null;
  if (body.username !== undefined) {
    const u = readUsername(body.username);
    if (u.error) errors.username = u.error;
    else username = u.username;
  }
  if (Object.keys(errors).length) return fail(422, "Please check the highlighted fields.", { errors });

  try {
    await db()`update members set data = data || ${JSON.stringify(changed(member.data, data))}::jsonb, username = ${username}
      where id = ${member.id} and (${data.name === member.data?.name}::boolean or data->'ninCheck' is not distinct from ${member.data?.ninCheck ? JSON.stringify(member.data.ninCheck) : null}::jsonb)`;
  } catch (error) {
    if (error?.code === "23505") return fail(409, "That username is taken. Try another.", { errors: { username: "Already taken." } });
    throw error;
  }
  const [row] = await db()`select * from members where id = ${member.id}`;
  if (row.data?.name !== data.name) return fail(409, "Your NIN was just confirmed, so your name is now fixed. Contact the Movement to correct it.");
  return reply({ member: memberView(row), ...(await communitiesFor(row)) });
});

/**
 * Deletes the member's account and everything stored with it, as the App
 * Store and Play Store require. The audit log keeps only that a deletion
 * happened and the reference it removed, for the coordinators' records.
 * A rejected member's NIN fingerprint is kept too, so joining again can't undo
 * the rejection (ninApproves in lib/submissions.js).
 * The member's password is asked for again (lib/step-up.js).
 */
export const DELETE = withMember(async (request, member) => {
  const body = await readJson(request);
  if (body?.confirm !== "DELETE") return fail(422, "Confirm the deletion first.");
  const denied = await confirmPassword(member, body, "delete your account");
  if (denied) return denied;
  // Money left in the wallet belongs to the member: it must leave first, or it would be lost with the account.
  const [w] = await db()`select coalesce((select balance_kobo from wallets where member_id = ${member.id}), 0)::bigint as balance,
    (select count(*) from wallet_ledger where member_id = ${member.id} and kind = 'withdrawal' and status = 'pending')::int as pending`;
  if (Number(w.balance) > 0 || w.pending > 0) {
    const naira = (Number(w.balance) / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 });
    return fail(409, w.pending > 0 ? "A withdrawal is still on its way. Delete your account once it has arrived." : `Your wallet still holds ₦${naira}. Withdraw it first, then delete your account.`, { code: "wallet_not_empty" });
  }
  // Their bank account number stops taking money; if Monnify can't be reached, the log says to close it by hand.
  const closed = await closeAccount(member.id);
  await db().transaction([
    db()`insert into audit_log (admin_id, action, target, detail) values (null, 'member.self_deleted', ${member.reference}, ${JSON.stringify({ via: "app", ...(member.status === "rejected" && member.nin_hash ? { rejectedNin: member.nin_hash } : {}), ...(closed ? {} : { closeMonnifyAccount: `wallet_${member.id}` }) })}::jsonb)`,
    db()`delete from members where id = ${member.id}`,
  ]);
  return reply({ ok: true });
});
