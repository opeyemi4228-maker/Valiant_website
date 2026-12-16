import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaLabel, areaOf, logLeader, treasuryOf } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { overLimit } from "@/lib/submissions";

const PERIOD = /^\d{4}-\d{2}$/;
const MAX_ROWS = 50_000;

/** Spreadsheet-safe: quotes every cell, and stops a leading = + - @ being read as a formula. */
const cell = (value) => {
  const s = String(value ?? "");
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const money = (k) => (Number(k ?? 0) / 100).toFixed(2);

/**
 * GET /lead/treasury/export?from=YYYY-MM&to=YYYY-MM
 * The money report: every due paid in the leader's area over those months
 * (default: the last six), with the share each treasury received, as CSV text
 * the phone saves and shares. For the Coordinator and Finance Director.
 */
export const GET = withLeader(async (request, member, leader) => {
  if (await overLimit(`treasury-export:${member.id}`, { limit: 20, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "You've exported several times this hour. Please wait a little.");
  }
  const url = new URL(request.url);
  const now = new Date();
  const ym = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit" }).format(d);
  const to = PERIOD.test(url.searchParams.get("to") ?? "") ? url.searchParams.get("to") : ym(now);
  const from = PERIOD.test(url.searchParams.get("from") ?? "") ? url.searchParams.get("from") : ym(new Date(now.getFullYear(), now.getMonth() - 5, 15));
  if (from > to) return fail(422, "The first month must come before the last.");
  const a = areaOf(leader);
  const lgaKey = a.lga ? `${a.state}|${a.lga}` : null;

  const rows = await db()`
    select d.period, d.amount_kobo, d.shares, d.created_at, d.ledger_ref, m.reference, m.data
    from dues_charges d left join members m on m.id = d.member_id
    where d.period between ${from} and ${to}
      and (${a.state}::text is null or d.state = ${a.state})
      and (${lgaKey}::text is null or d.lga_key = ${lgaKey})
      and (${a.wardCode}::text is null or d.ward_code = ${a.wardCode})
      and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
    order by d.period, d.created_at
    limit ${MAX_ROWS}`;

  const head = ["Month", "Paid at", "Reference", "Member", "State", "LGA", "Ward", "Polling unit", "Dues (NGN)", "Ward share", "LGA share", "State share", "National share", "Receipt"];
  const lines = [head.map(cell).join(",")];
  let total = 0;
  for (const r of rows) {
    const d = r.data ?? {};
    const s = r.shares ?? {};
    total += Number(r.amount_kobo);
    lines.push(
      [r.period, new Date(r.created_at).toISOString(), r.reference, d.name || "A former member", d.state, d.lga, d.ward, d.pollingUnit, money(r.amount_kobo), money(s.ward), money(s.lga), money(s.state), money(s.national), r.ledger_ref]
        .map(cell)
        .join(",")
    );
  }
  lines.push(["Total", "", "", `${rows.length} payments`, "", "", "", "", money(total), "", "", "", "", ""].map(cell).join(","));
  const area = slug(treasuryOf(leader)?.level === "national" ? "national-hq" : areaLabel(leader)) || "movement";
  await logLeader(member.id, "treasury.export", null, { from, to, rows: rows.length });
  return reply({ filename: `dues-${area}-${from}_to_${to}.csv`, rows: rows.length, total: total / 100, csv: lines.join("\r\n") + "\r\n" });
}, "treasury");
