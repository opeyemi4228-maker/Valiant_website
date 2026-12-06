import { cronAuthorized } from "@/lib/cron";
import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { DUE_DAY, naira, payDues, periodLabel, periodOf } from "@/lib/wallet";

/**
 * Monthly dues, taken from each member's wallet on the 28th. Vercel Cron calls
 * this every 15 minutes on that day (vercel.json); each run charges a batch of
 * members not yet attempted this month, so a big register is worked through
 * across runs without timing out.
 *
 * Safe to repeat: payDues is unique per member per month in the database, and
 * dues_attempts records each member's outcome once, so nobody is charged or
 * told twice. Members short of funds are told on the day and can pay from the
 * app any time before the month ends.
 */

const BATCH = 150;
const BUDGET_MS = 45_000;

/** Today's day of the month in Nigeria (WAT, UTC+1). */
const lagosDay = (now = new Date()) => new Date(now.getTime() + 60 * 60 * 1000).getUTCDate();

export async function GET(request) {
  if (!cronAuthorized(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  if (lagosDay() < DUE_DAY) return Response.json({ skipped: "Dues are taken on the 28th." });

  const period = periodOf();
  const started = Date.now();
  const tally = { paid: 0, short: 0, free: 0, already: 0, errors: 0 };

  while (Date.now() - started < BUDGET_MS) {
    const members = await db()`
      select m.* from members m
      where m.status <> 'rejected'
        and not exists (select 1 from dues_attempts a where a.member_id = m.id and a.period = ${period})
      order by m.id limit ${BATCH}`;
    if (!members.length) break;

    for (const member of members) {
      if (Date.now() - started >= BUDGET_MS) break;
      try {
        const result = await payDues(member);
        // Claim the attempt first: if two runs overlap, only one notifies.
        const [claimed] = await db()`insert into dues_attempts (member_id, period, outcome)
          values (${member.id}, ${period}, ${result.status}) on conflict do nothing returning member_id`;
        tally[result.status] += 1;
        if (!claimed) continue;
        const label = periodLabel(period);
        if (result.status === "paid") {
          await notify(member.id, {
            type: "dues_deducted",
            body: `Your ${label} dues of ₦${naira(result.amount).toLocaleString("en-NG")} were paid from your wallet. Thank you.`,
            target: "wallet",
          });
        } else if (result.status === "short") {
          await notify(member.id, {
            type: "dues_failed",
            body: `Your ${label} dues of ₦${naira(result.amount).toLocaleString("en-NG")} couldn't be taken: your wallet is short. Add money and tap Pay now.`,
            target: "wallet",
          });
        }
      } catch (error) {
        tally.errors += 1;
        console.error("[dues] member", member.id, error.message);
      }
    }
  }

  const [{ left }] = await db()`select count(*)::int as left from members m where m.status <> 'rejected'
    and not exists (select 1 from dues_attempts a where a.member_id = m.id and a.period = ${period})`;
  console.log("[dues]", period, tally, "left:", left);
  return Response.json({ period, ...tally, left });
}
