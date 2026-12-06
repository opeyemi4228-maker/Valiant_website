import { after } from "next/server";
import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { reply, withMember } from "@/lib/mobile-api";
import { monnifyReady, payoutsReady } from "@/lib/monnify";
import { accountFor, accountView, claimMemberCheck, reconcileAccount, redact } from "@/lib/reserved-accounts";
import {
  balanceOf, categoryOf, computeShares, DUE_DAY, duesKobo, duesStreak, ledgerView, naira, periodLabel, periodOf,
  WITHDRAW_MAX, WITHDRAW_MIN,
} from "@/lib/wallet";

/** The member's own account. A problem here must not hide their balance. */
const ownAccount = (memberId) =>
  accountFor(memberId).catch((error) => {
    console.error("[wallet] account lookup failed:", error.message);
    return null;
  });

/** After the reply: credits any transfer whose webhook never arrived. */
async function recover(memberId) {
  try {
    const row = monnifyReady() ? await claimMemberCheck(memberId) : null;
    if (!row) return;
    for (const c of await reconcileAccount(row)) {
      await notify(c.memberId, { type: "wallet", body: `₦${naira(c.amountKobo).toLocaleString("en-NG")} arrived in your wallet.`, target: "wallet" });
    }
  } catch (error) {
    console.error("[wallet] transfer check failed:", redact(error.message));
  }
}

/** GET /wallet: balance, account number, this month's dues, streak and recent activity. */
export const GET = withMember(async (_request, member) => {
  const period = periodOf();
  const amount = duesKobo(member);
  const [balance, account, streak, paid, recent, totals, saved] = await Promise.all([
    balanceOf(member.id),
    ownAccount(member.id),
    duesStreak(member.id),
    db()`select id, created_at from dues_charges where member_id = ${member.id} and period = ${period}`,
    db()`select * from wallet_ledger where member_id = ${member.id}
      and (status <> 'failed' or created_at > now() - interval '3 days')
      order by created_at desc limit 20`,
    // All time: money in (deposits and rewards), money out (withdrawals), and money given (dues and causes).
    db()`select
        coalesce(sum(amount_kobo) filter (where kind = 'deposit' and status = 'success'), 0)::bigint as deposited,
        coalesce(-sum(amount_kobo) filter (where kind = 'withdrawal' and status = 'success'), 0)::bigint as withdrawn,
        coalesce(-sum(amount_kobo) filter (where kind in ('dues', 'gift') and status = 'success'), 0)::bigint as given
      from wallet_ledger where member_id = ${member.id}`,
    db()`select * from payout_accounts where member_id = ${member.id} order by created_at desc limit 10`,
  ]);
  if (account) after(() => recover(member.id));
  const [y, m] = period.split("-").map(Number);
  return reply({
    balance: naira(balance),
    payments: monnifyReady(),
    payouts: payoutsReady(),
    ...accountView(account),
    dues: {
      period,
      label: periodLabel(period),
      amount: naira(amount),
      category: categoryOf(member),
      dueDate: new Date(Date.UTC(y, m - 1, DUE_DAY, 12)).toISOString(),
      paid: Boolean(paid[0]),
      paidAt: paid[0] ? new Date(paid[0].created_at).toISOString() : null,
      shares: Object.fromEntries(Object.entries(computeShares(amount)).map(([k, v]) => [k, naira(v)])),
      // Taken from the wallet automatically on the 28th (app/api/cron/dues).
      auto: true,
    },
    totals: { deposited: naira(totals[0].deposited), withdrawn: naira(totals[0].withdrawn), given: naira(totals[0].given) },
    withdrawLimits: { min: WITHDRAW_MIN, max: WITHDRAW_MAX },
    payoutAccounts: saved.map((a) => ({
      id: String(a.id),
      bankName: a.bank_name,
      bankCode: a.bank_code,
      accountNumber: a.account_number,
      accountName: a.account_name,
    })),
    streak,
    recent: recent.map(ledgerView),
  });
});
