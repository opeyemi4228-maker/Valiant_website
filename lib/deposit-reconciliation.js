import "server-only";
import { MonnifyError, transactionStatus } from "@/lib/monnify";
import { kobo, markFailed, settleDeposit } from "@/lib/wallet";

/** A checkout left open this long without payment is treated as abandoned. */
export const ABANDON_AFTER_MS = 24 * 60 * 60 * 1000;

const NOT_FOUND = /not found|could not find|no transaction|does not exist/i;

/**
 * Asks Monnify about one pending checkout deposit and settles it.
 * Answers "success", "failed" or "pending". Throws only when Monnify can't be
 * reached, so the caller can try again later.
 *
 * Marking a deposit failed is always safe: if the money does arrive later,
 * the webhook or the next check still credits it (settleDeposit accepts a
 * failed row), and it is credited once.
 */
export async function reconcileDeposit(row, now = Date.now()) {
  const stale = now - new Date(row.created_at).getTime() > ABANDON_AFTER_MS;
  let t;
  try {
    t = await transactionStatus(row.reference);
  } catch (error) {
    // Monnify has no record: the member never reached the payment step.
    if (stale && error instanceof MonnifyError && NOT_FOUND.test(error.message)) {
      await markFailed(row.reference, "ABANDONED");
      return "failed";
    }
    throw error;
  }
  if (t.paymentReference && t.paymentReference !== row.reference) throw new Error("Deposit reconciliation reference does not match");
  if (t.paymentStatus === "PAID" || t.paymentStatus === "OVERPAID") {
    const paid = kobo(Number(t.amountPaid));
    if (!Number.isSafeInteger(paid) || paid <= 0) throw new Error("Deposit reconciliation amount is invalid");
    await settleDeposit(row.reference, paid, t.transactionReference ?? null);
    return "success";
  }
  if (["FAILED", "CANCELLED", "EXPIRED", "REVERSED"].includes(t.paymentStatus)) {
    await markFailed(row.reference, t.paymentStatus);
    return "failed";
  }
  if (stale) {
    await markFailed(row.reference, "ABANDONED");
    return "failed";
  }
  return "pending";
}
