import "server-only";
import { transferStatus } from "@/lib/monnify";
import { kobo, settleWithdrawal } from "@/lib/wallet";

/** Query only: never initiate a second payout while reconciling an uncertain one. */
export async function reconcilePayout(row) {
  const t = await transferStatus(row.reference);
  if (t.reference !== row.reference || t.currency !== "NGN" ||
      kobo(Number(t.amount)) !== -Number(row.amount_kobo) ||
      t.destinationAccountNumber !== row.detail.accountNumber ||
      t.destinationBankCode !== row.detail.bankCode) throw new Error("Payout reconciliation details do not match");
  if (["SUCCESS", "COMPLETED"].includes(t.status)) await settleWithdrawal(row.reference, "success");
  else if (["FAILED", "EXPIRED", "REVERSED"].includes(t.status)) {
    await settleWithdrawal(row.reference, t.status === "REVERSED" ? "reversed" : "failed", t.status);
  }
}
