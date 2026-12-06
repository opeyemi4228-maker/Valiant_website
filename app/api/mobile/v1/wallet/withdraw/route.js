import { fail, reply, withMember } from "@/lib/mobile-api";
import { payoutsReady, transferSingle, validateAccount } from "@/lib/monnify";
import { operation, operationReference } from "@/lib/payment-operation";
import { overLimit, readJson, text } from "@/lib/submissions";
import { db } from "@/lib/db";
import { confirmPassword } from "@/lib/step-up";
import { balanceOf, holdWithdrawal, kobo, naira, settleWithdrawal, WITHDRAW_MAX, WITHDRAW_MIN } from "@/lib/wallet";

const MIN = WITHDRAW_MIN;
const MAX = WITHDRAW_MAX;

/** One stable Idempotency-Key per user intent, reused across network retries. */
export const POST = withMember(async (request, member) => {
  if (!payoutsReady()) return fail(503, "Withdrawals open soon.");
  if (member.status !== "verified") return fail(403, "Withdrawals open once your membership is verified. Confirm your NIN in Settings.");
  const reference = operationReference(request, member.id, "wd");
  if (!reference) return fail(400, "Send an Idempotency-Key of 16 to 128 letters, digits, underscores or hyphens.");
  const body = await readJson(request);
  const amount = Number(body?.amount);
  const bankCode = text(body?.bankCode, 10);
  const accountNumber = text(body?.accountNumber, 10);
  if (!Number.isSafeInteger(amount) || amount < MIN || amount > MAX) return fail(422, `Withdraw a whole-naira amount between ₦${MIN.toLocaleString("en-NG")} and ₦${MAX.toLocaleString("en-NG")}.`);
  if (!/^\d{10}$/.test(accountNumber) || !/^\d{2,10}$/.test(bankCode)) return fail(422, "Choose a bank and enter a 10-digit account number.");
  const replay = async (row) => {
    if (Number(row.amount_kobo) !== -kobo(amount) || row.detail.bankCode !== bankCode || row.detail.accountNumber !== accountNumber) {
      return fail(409, "This Idempotency-Key was already used for a different withdrawal.");
    }
    return reply({ reference, status: row.status, balance: naira(await balanceOf(member.id)), accountName: row.detail.accountName });
  };
  const previous = await operation(reference, member.id);
  if (previous) return replay(previous);
  if (await overLimit(`withdraw:${member.id}`, { limit: 5, windowMs: 60 * 60 * 1000 })) return fail(429, "Too many withdrawals this hour. Please wait a little.");
  // Money leaving the Movement: the password again, not just the session. A
  // replay of a withdrawal already made (above) moves nothing, so it needs none.
  const denied = await confirmPassword(member, body, "send money from your wallet");
  if (denied) return denied;
  let account;
  try { account = await validateAccount(accountNumber, bankCode); }
  catch { return fail(503, "We couldn't verify that bank account. Check the details or try again later."); }
  const detail = { bankCode, bankName: text(body?.bankName, 80), accountNumber, accountName: account.accountName };
  // "Remember this account": saved with the name the bank confirmed, never a typed one.
  if (body?.save === true && detail.bankName) {
    await db()`insert into payout_accounts (member_id, bank_code, bank_name, account_number, account_name)
      values (${member.id}, ${bankCode}, ${detail.bankName}, ${accountNumber}, ${account.accountName})
      on conflict (member_id, bank_code, account_number) do update set account_name = excluded.account_name, bank_name = excluded.bank_name`.catch((e) => console.error("[wallet] save payout account:", e.message));
  }
  let balance;
  try { balance = await holdWithdrawal(member.id, { amountKobo: kobo(amount), reference, detail }); }
  catch (error) {
    // The losing transaction rolls its debit back on the unique reference.
    if (error.code !== "23505") throw error;
    const winner = await operation(reference, member.id);
    if (!winner) throw error;
    return replay(winner);
  }
  if (balance === null) {
    const winner = await operation(reference, member.id);
    return winner ? replay(winner) : fail(402, "Your wallet balance is lower than that amount.", { code: "insufficient" });
  }
  try {
    const t = await transferSingle({ amountNaira: amount, reference, narration: "Valiant wallet withdrawal", bankCode, accountNumber, accountName: account.accountName });
    if (["SUCCESS", "COMPLETED"].includes(t.status)) await settleWithdrawal(reference, "success");
    else if (["FAILED", "REVERSED", "EXPIRED"].includes(t.status)) await settleWithdrawal(reference, t.status === "REVERSED" ? "reversed" : "failed", t.status);
  } catch (error) {
    // A lost response is NOT proof the bank transfer failed. Never refund or
    // resubmit automatically. Signed webhooks or reconciliation settle it.
    console.error("[wallet] payout requires reconciliation:", reference, error.message);
  }
  return replay(await operation(reference, member.id));
});
