import { db } from "@/lib/db";
import { withLeader } from "@/lib/lead-api";
import { areaLabel, areaOf, logLeader, titleOf } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { overLimit } from "@/lib/submissions";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 50_000;

/** Spreadsheet-safe: quotes every cell, and stops a leading = + - @ being read as a formula. */
const cell = (value) => {
  const s = String(value ?? "");
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * GET /lead/members/export?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Everyone in the leader's area who joined in that period (default: the last
 * 30 days), as CSV text the phone saves and shares.
 */
export const GET = withLeader(async (request, member, leader) => {
  if (await overLimit(`lead-export:${member.id}`, { limit: 20, windowMs: 60 * 60 * 1000 })) {
    return fail(429, "You've exported several times this hour. Please wait a little.");
  }
  const url = new URL(request.url);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date());
  const monthAgo = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date(Date.now() - 30 * 86_400_000));
  const from = DAY.test(url.searchParams.get("from") ?? "") ? url.searchParams.get("from") : monthAgo;
  const to = DAY.test(url.searchParams.get("to") ?? "") ? url.searchParams.get("to") : today;
  if (from > to) return fail(422, "The start date must be before the end date.");
  const a = areaOf(leader);

  const rows = await db()`
    select m.reference, m.phone, m.email, m.status, m.received_at, m.data, l.level as leader_level, l.role as leader_role
    from members m left join leaders l on l.member_id = m.id and l.ended_at is null
    where (${a.state}::text is null or m.data->>'state' = ${a.state})
      and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
      and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
      and (m.received_at at time zone 'Africa/Lagos')::date between ${from}::date and ${to}::date
    order by m.received_at
    limit ${MAX_ROWS}`;

  const head = ["Reference", "Name", "Phone", "Email", "State", "LGA", "Ward", "Ward code", "Polling unit", "Occupation", "Category", "Status", "Role", "Joined"];
  const lines = [head.map(cell).join(",")];
  for (const r of rows) {
    const d = r.data ?? {};
    lines.push(
      [r.reference, d.name, r.phone, r.email, d.state, d.lga, d.ward, d.wardCode, d.pollingUnit, d.occupation, d.category || "regular", r.status, r.leader_level ? titleOf(r.leader_level, r.leader_role) : "", new Date(r.received_at).toISOString()]
        .map(cell)
        .join(",")
    );
  }
  const area = slug(areaLabel(leader)) || "movement";
  await logLeader(member.id, "members.export", null, { from, to, rows: rows.length });
  return reply({ filename: `members-${area}-${from}_to_${to}.csv`, rows: rows.length, csv: lines.join("\r\n") + "\r\n" });
}, "export");
