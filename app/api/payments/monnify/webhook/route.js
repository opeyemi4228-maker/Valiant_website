import { notify } from "@/lib/feed";
import { verifySignature } from "@/lib/monnify";
import { creditTransfer } from "@/lib/reserved-accounts";
import { kobo, settleDeposit, settleWithdrawal } from "@/lib/wallet";

/**
 * POST /api/payments/monnify/webhook: Monnify tells us money moved.
 *
 *  - SUCCESSFUL_TRANSACTION from checkout: settles the pending deposit.
 *  - SUCCESSFUL_TRANSACTION to a reserved account: credits that member once,
 *    keyed by Monnify's transaction reference.
 *  - SUCCESSFUL / FAILED / REVERSED_DISBURSEMENT: settles a withdrawal,
 *    putting the money back if it failed.
 *
 * The signature is checked on the raw body. Everything is idempotent, so
 * Monnify retrying a delivery is harmless. Always answers 200 once verified,
 * so Monnify doesn't retry forever on an event we deliberately ignore.
 */
/** The money has already moved; a lost notice must not make Monnify resend the event. */
const tell = (memberId, body) =>
  notify(memberId, { type: "wallet", body, target: "wallet" }).catch((e) => console.error("[monnify] notify failed:", e.message));

export async function POST(request) {
  const raw = await request.text();
  if (!verifySignature(raw, request.headers.get("monnify-signature"))) return new Response("Bad signature", { status: 401 });
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response("Bad body", { status: 400 });
  }
  const type = event?.eventType;
  const d = event?.eventData ?? {};

  try {
    if (type === "SUCCESSFUL_TRANSACTION") {
      const paid = kobo(Number(d.amountPaid ?? 0));
      if (d.product?.type === "RESERVED_ACCOUNT") {
        const done = await creditTransfer(d);
        if (done) await tell(done.memberId, `₦${(done.amountKobo / 100).toLocaleString("en-NG")} arrived in your wallet.`);
      } else if (d.paymentReference && paid > 0) {
        const done = await settleDeposit(d.paymentReference, paid, d.transactionReference ?? null);
        if (done) await tell(done.member_id, `₦${(paid / 100).toLocaleString("en-NG")} added to your wallet.`);
      }
    } else if (type === "SUCCESSFUL_DISBURSEMENT") {
      await settleWithdrawal(d.reference, "success");
    } else if (type === "FAILED_DISBURSEMENT" || type === "REVERSED_DISBURSEMENT") {
      await settleWithdrawal(d.reference, type === "REVERSED_DISBURSEMENT" ? "reversed" : "failed", type);
    }
  } catch (error) {
    console.error("[monnify] webhook failed:", error.message);
    // Let Monnify retry: nothing above can apply twice.
    return new Response("Retry later", { status: 500 });
  }
  return new Response("OK");
}
