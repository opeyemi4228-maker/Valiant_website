import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaLabel, areaOf, treasuryOf } from "@/lib/leaders";
import { reply } from "@/lib/mobile-api";
import { periodLabel, periodOf, SPLIT_BP } from "@/lib/wallet";

/**
 * GET /lead/treasury?before=<chargeId>: the money in this leader's area, for
 * its Coordinator and Finance Director. The treasury they look after (National
 * HQ, their state, LGA or ward): its balance, the last six months of dues
 * received, how many members paid this month, and a statement naming the
 * member each share came from. A polling unit holds no treasury, so its view
 * is the dues its own members paid (shared up from the ward).
 */
export const GET = withLeader(async (request, _member, leader) => {
  const t = treasuryOf(leader);
  const a = areaOf(leader);
  const before = /^\d+$/.test(new URL(request.url).searchParams.get("before") || "") ? new URL(request.url).searchParams.get("before") : null;
  // This area's share of each due ('amount' for a polling unit: the whole due).
  const share = t ? t.level : "amount";
  const lgaKey = a.lga ? `${a.state}|${a.lga}` : null;
  const period = periodOf();

  const [[balance], months, statement, [collection]] = await Promise.all([
    t ? db()`select balance_kobo, updated_at from treasuries where level = ${t.level} and place_key = ${t.key}` : Promise.resolve([]),
    db()`select d.period,
        sum(case when ${share} = 'amount' then d.amount_kobo else (d.shares->>${share})::bigint end)::bigint as kobo,
        sum(d.amount_kobo)::bigint as dues, count(*)::int as payers
      from dues_charges d left join members m on m.id = d.member_id
      where (${a.state}::text is null or d.state = ${a.state})
        and (${lgaKey}::text is null or d.lga_key = ${lgaKey})
        and (${a.wardCode}::text is null or d.ward_code = ${a.wardCode})
        and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
        and d.created_at > now() - interval '7 months'
      group by d.period order by d.period desc limit 6`,
    db()`select d.id, d.period, d.amount_kobo,
        case when ${share} = 'amount' then d.amount_kobo else (d.shares->>${share})::bigint end as share_kobo,
        d.created_at, m.data->>'name' as name, m.reference
      from dues_charges d left join members m on m.id = d.member_id
      where (${a.state}::text is null or d.state = ${a.state})
        and (${lgaKey}::text is null or d.lga_key = ${lgaKey})
        and (${a.wardCode}::text is null or d.ward_code = ${a.wardCode})
        and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
        and (${before}::bigint is null or d.id < ${before}::bigint)
      order by d.id desc limit 31`,
    // Who owes dues this month (verified members in a paying category), and how many have paid.
    db()`select count(*) filter (where coalesce(m.data->>'category', 'regular') in ('regular', 'professional'))::int as owing,
        count(*) filter (where exists (select 1 from dues_charges d where d.member_id = m.id and d.period = ${period}))::int as paid
      from members m
      where m.status = 'verified'
        and (${a.state}::text is null or m.data->>'state' = ${a.state})
        and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
        and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode})
        and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})`,
  ]);

  const page = statement.slice(0, 30);
  const owing = collection?.owing ?? 0;
  const paid = collection?.paid ?? 0;
  return reply({
    level: t ? t.level : "pu",
    name: t?.level === "national" ? "National HQ" : areaLabel(leader),
    // A polling unit has no treasury: no balance and no share, just what its members paid.
    hasTreasury: Boolean(t),
    sharePercent: t ? SPLIT_BP[t.level] / 100 : null,
    split: Object.fromEntries(Object.entries(SPLIT_BP).map(([k, v]) => [k, v / 100])),
    balance: t ? Number(balance?.balance_kobo ?? 0) / 100 : null,
    updatedAt: balance?.updated_at ? new Date(balance.updated_at).toISOString() : null,
    period,
    periodLabel: periodLabel(period),
    collection: { owing, paid, unpaid: Math.max(0, owing - paid), rate: owing ? Math.round((paid / owing) * 100) : null },
    months: months.map((m) => ({ period: m.period, label: periodLabel(m.period), amount: Number(m.kobo ?? 0) / 100, dues: Number(m.dues ?? 0) / 100, payers: m.payers })),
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
}, "treasury");
