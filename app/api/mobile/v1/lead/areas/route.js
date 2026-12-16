import { db } from "@/lib/db";
import { states } from "@/lib/geography";
import { stateTree } from "@/lib/geography-server";
import { withLeader } from "@/lib/lead-api";
import { areaOf, contains, stateLabel, TITLES } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { periodOf, SPLIT_BP } from "@/lib/wallet";

/**
 * GET /lead/areas?state=&lga=: every area directly under a place, side by
 * side: its treasury balance and this month's dues, members and growth, how
 * many it has recruited, and who leads it. The National Coordinator compares the 37
 * states; a State Coordinator their LGAs; an LGA Coordinator their wards.
 * Never above the leader's own seat.
 */
export const GET = withLeader(async (request, _member, leader) => {
  const url = new URL(request.url);
  const mine = areaOf(leader);
  const here = {
    state: mine.state ?? url.searchParams.get("state") ?? null,
    lga: mine.lga ?? (mine.state || url.searchParams.get("state") ? url.searchParams.get("lga") : null) ?? null,
  };
  if (!contains(mine, { state: here.state, lga: here.lga, wardCode: mine.wardCode })) return fail(403, "That area is outside your jurisdiction.");
  if (mine.wardCode) return reply({ level: null, title: null, crumbs: [], areas: [], totals: null });

  let level;
  let areas;
  if (!here.state) {
    level = "state";
    areas = states.map((s) => ({ key: s.name, name: stateLabel(s.name), state: s.name, lga: null }));
  } else {
    const tree = await stateTree(here.state);
    if (!tree) return fail(404, "That state couldn't be found.");
    if (!here.lga) {
      level = "lga";
      areas = tree.lgas.map((l) => ({ key: `${here.state}|${l.name}`, name: `${l.name} LGA`, state: here.state, lga: l.name }));
    } else {
      const l = tree.lgas.find((x) => x.name === here.lga);
      if (!l) return fail(404, "That LGA couldn't be found.");
      level = "ward";
      areas = l.wards.map((w) => ({ key: w.code, name: `${w.name} Ward`, state: here.state, lga: here.lga, wardCode: w.code }));
    }
  }
  const field = { state: "state", lga: "lga", ward: "wardCode" }[level];
  const keyOf = (r) => (level === "lga" ? `${here.state}|${r.k}` : r.k);
  const period = periodOf();

  const [members, recruits, balances, dues, holders] = await Promise.all([
    db()`select m.data->>${field} as k, count(*)::int as members,
        count(*) filter (where m.status = 'verified')::int as verified,
        count(*) filter (where m.received_at >= date_trunc('month', now()))::int as month,
        count(*) filter (where m.received_at >= date_trunc('month', now()) - interval '1 month' and m.received_at < date_trunc('month', now()))::int as last_month
      from members m
      where (${here.state}::text is null or m.data->>'state' = ${here.state})
        and (${here.lga}::text is null or m.data->>'lga' = ${here.lga})
      group by 1`,
    // Recruitment is counted where the recruiter lives.
    db()`select m.data->>${field} as k, count(r.id)::int as recruits, count(distinct m.id)::int as recruiters,
        count(r.id) filter (where r.received_at >= date_trunc('month', now()))::int as recruits_month
      from members m join members r on r.data->>'referredBy' = m.reference
      where (${here.state}::text is null or m.data->>'state' = ${here.state})
        and (${here.lga}::text is null or m.data->>'lga' = ${here.lga})
      group by 1`,
    db()`select place_key, balance_kobo from treasuries where level = ${level} and place_key = any(${areas.map((x) => x.key)}::text[])`,
    db()`select case ${level} when 'state' then d.state when 'lga' then d.lga_key else d.ward_code end as k,
        sum((d.shares->>${level})::bigint)::bigint as kobo, count(*)::int as payers
      from dues_charges d where d.period = ${period}
        and (${here.state}::text is null or d.state = ${here.state})
      group by 1`,
    db()`select l.place_key, m.data->>'name' as name from leaders l join members m on m.id = l.member_id
      where l.ended_at is null and l.level = ${level} and l.place_key = any(${areas.map((x) => x.key)}::text[])`,
  ]);
  const by = (rows, key = keyOf) => new Map(rows.map((r) => [key(r), r]));
  const M = by(members);
  const R = by(recruits);
  const B = new Map(balances.map((b) => [b.place_key, Number(b.balance_kobo)]));
  const D = by(dues, (r) => r.k);
  const H = new Map(holders.map((h) => [h.place_key, h.name]));

  const rows = areas.map((x) => {
    const m = M.get(x.key) ?? {};
    const r = R.get(x.key) ?? {};
    const d = D.get(x.key) ?? {};
    return {
      key: x.key,
      name: x.name,
      place: { state: x.state, lga: x.lga ?? null, wardCode: x.wardCode ?? null },
      members: m.members ?? 0,
      verified: m.verified ?? 0,
      newMonth: m.month ?? 0,
      newLastMonth: m.last_month ?? 0,
      recruits: r.recruits ?? 0,
      recruitsMonth: r.recruits_month ?? 0,
      recruiters: r.recruiters ?? 0,
      balance: (B.get(x.key) ?? 0) / 100,
      duesMonth: Number(d.kobo ?? 0) / 100,
      payersMonth: d.payers ?? 0,
      leader: H.get(x.key) ? { name: H.get(x.key), title: TITLES[level] } : null,
    };
  });
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  const crumbs = [{ label: "Nigeria", state: null, lga: null, locked: mine.state !== null }];
  if (here.state) crumbs.push({ label: stateLabel(here.state), state: here.state, lga: null, locked: mine.lga !== null });
  if (here.lga) crumbs.push({ label: `${here.lga} LGA`, state: here.state, lga: here.lga, locked: true });
  return reply({
    level,
    title: TITLES[level],
    sharePercent: SPLIT_BP[level] / 100,
    period,
    crumbs,
    areas: rows,
    totals: { members: sum("members"), newMonth: sum("newMonth"), recruits: sum("recruits"), recruitsMonth: sum("recruitsMonth"), balance: sum("balance"), duesMonth: sum("duesMonth"), led: rows.filter((r) => r.leader).length },
  });
}, "areas");
