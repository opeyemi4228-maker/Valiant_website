import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaLabel, treasuryOf } from "@/lib/leaders";
import { reply } from "@/lib/mobile-api";
import { periodLabel, SPLIT_BP } from "@/lib/wallet";

/**
 * GET /lead/treasury?before=<chargeId>: the treasury this leader looks after
 * (National HQ, their state, LGA or ward): its balance, the last six months
 * of dues received, and a statement naming the member each share came from.
 */
export const GET = withLeader(async (request, _member, leader) => {
  const t = treasuryOf(leader);
  const before = /^\d+$/.test(new URL(request.url).searchParams.get("before") || "") ? new URL(request.url).searchParams.get("before") : null;
  // Which dues_charges belong to this treasury, and its share of each.
  const match = { national: null, state: t.level === "state" ? t.key : null, lga: t.level === "lga" ? t.key : null, ward: t.level === "ward" ? t.key : null };

  const [[balance], months, statement] = await Promise.all([
    db()`select balance_kobo, updated_at from treasuries where level = ${t.level} and place_key = ${t.key}`,
    db()`select d.period, sum((d.shares->>${t.level})::bigint)::bigint as kobo, count(*)::int as payers
      from dues_charges d
      where (${match.state}::text is null or d.state = ${match.state})
        and (${match.lga}::text is null or d.lga_key = ${match.lga})
        and (${match.ward}::text is null or d.ward_code = ${match.ward})
        and d.created_at > now() - interval '7 months'
      group by d.period order by d.period desc limit 6`,
    db()`select d.id, d.period, d.amount_kobo, (d.shares->>${t.level})::bigint as share_kobo, d.created_at,
        m.data->>'name' as name, m.reference
      from dues_charges d left join members m on m.id = d.member_id
      where (${match.state}::text is null or d.state = ${match.state})
        and (${match.lga}::text is null or d.lga_key = ${match.lga})
        and (${match.ward}::text is null or d.ward_code = ${match.ward})
        and (${before}::bigint is null or d.id < ${before}::bigint)
      order by d.id desc limit 31`,
  ]);

  const page = statement.slice(0, 30);
  return reply({
    level: t.level,
    name: t.level === "national" ? "National HQ" : areaLabel(leader),
    sharePercent: SPLIT_BP[t.level] / 100,
    split: Object.fromEntries(Object.entries(SPLIT_BP).map(([k, v]) => [k, v / 100])),
    balance: Number(balance?.balance_kobo ?? 0) / 100,
    updatedAt: balance?.updated_at ? new Date(balance.updated_at).toISOString() : null,
    months: months.map((m) => ({ period: m.period, label: periodLabel(m.period), amount: Number(m.kobo ?? 0) / 100, payers: m.payers })),
    statement: page.map((r) => ({
      id: String(r.id),
      period: r.period,
      member: r.name || "A former member",
      reference: r.reference || null,
      dues: Number(r.amount_kobo) / 100,
      share: Number(r.share_kobo ?? 0) / 100,
      at: new Date(r.created_at).toISOString(),
    })),
    next: statement.length > 30 ? String(page[page.length - 1].id) : null,
  });
});
