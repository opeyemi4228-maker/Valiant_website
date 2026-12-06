import { cronAuthorized } from "@/lib/cron";
import { db } from "@/lib/db";
import { reconcileDeposit } from "@/lib/deposit-reconciliation";
import { notify } from "@/lib/feed";
import { monnifyReady } from "@/lib/monnify";
import { reconcilePayout } from "@/lib/payout-reconciliation";
import { claimForCheck, reconcileAccount, redact } from "@/lib/reserved-accounts";
import { naira } from "@/lib/wallet";

/**
 * Settles payments that nobody came back to check. Vercel Cron calls this
 * every 30 minutes (vercel.json).
 *
 *  - Checkout deposits still pending after 10 minutes: asks Monnify, credits
 *    the ones that were paid, and closes the ones abandoned for a day.
 *  - Withdrawals still pending after 10 minutes: asks Monnify for the
 *    transfer's status. It only ever queries; it never sends money again.
 *  - Transfers to members' own account numbers: checks the accounts looked at
 *    longest ago and credits any transfer whose webhook never arrived.
 *
 * The webhook settles almost everything first. This is the safety net for a
 * missed webhook or a member who closed the app. Safe to repeat: every
 * settlement is once-only by reference.
 */

const BATCH = 100;
const ACCOUNTS = 25;
const BUDGET_MS = 45_000;

export async function GET(request) {
  if (!cronAuthorized(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  if (!monnifyReady()) return Response.json({ skipped: "Monnify is not configured." });

  const started = Date.now();
  const tally = { deposits: { success: 0, failed: 0, pending: 0, errors: 0 }, withdrawals: { settled: 0, pending: 0, errors: 0 }, transfers: { checked: 0, credited: 0, errors: 0 } };

  const deposits = await db()`select * from wallet_ledger
    where kind = 'deposit' and status = 'pending' and created_at < now() - interval '10 minutes'
    order by created_at limit ${BATCH}`;
  for (const row of deposits) {
    if (Date.now() - started >= BUDGET_MS) break;
    try {
      const status = await reconcileDeposit(row);
      tally.deposits[status] += 1;
      if (status === "success") {
        await notify(row.member_id, { type: "wallet", body: `₦${naira(row.amount_kobo).toLocaleString("en-NG")} added to your wallet.`, target: "wallet" })
          .catch((e) => console.error("[payments] notify:", e.message));
      }
    } catch (error) {
      tally.deposits.errors += 1;
      console.error("[payments] deposit", row.reference, error.message);
    }
  }

  const withdrawals = await db()`select * from wallet_ledger
    where kind = 'withdrawal' and status = 'pending' and created_at < now() - interval '10 minutes'
    order by created_at limit ${BATCH}`;
  for (const row of withdrawals) {
    if (Date.now() - started >= BUDGET_MS) break;
    try {
      await reconcilePayout(row);
      const [now] = await db()`select status from wallet_ledger where reference = ${row.reference}`;
      tally.withdrawals[now?.status === "pending" ? "pending" : "settled"] += 1;
    } catch (error) {
      tally.withdrawals.errors += 1;
      console.error("[payments] withdrawal", row.reference, error.message);
    }
  }

  for (const row of Date.now() - started < BUDGET_MS ? await claimForCheck(ACCOUNTS) : []) {
    if (Date.now() - started >= BUDGET_MS) break;
    try {
      const credits = await reconcileAccount(row);
      tally.transfers.checked += 1;
      tally.transfers.credited += credits.length;
      for (const c of credits) {
        await notify(c.memberId, { type: "wallet", body: `₦${naira(c.amountKobo).toLocaleString("en-NG")} arrived in your wallet.`, target: "wallet" })
          .catch((e) => console.error("[payments] notify:", e.message));
      }
    } catch (error) {
      tally.transfers.errors += 1;
      console.error("[payments] transfers", row.account_reference, redact(error.message));
    }
  }

  console.log("[payments]", JSON.stringify(tally));
  return Response.json(tally);
}
