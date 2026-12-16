import { db } from "@/lib/db";
import { isId, withLeader } from "@/lib/lead-api";
import { areaOf, logLeader } from "@/lib/leaders";
import { fail, reply } from "@/lib/mobile-api";
import { readJson } from "@/lib/submissions";

/** POST /lead/reports/:id { action: "actioned" | "dismissed" | "reopen" }: closes (or reopens) a report in the leader's area. */
export const POST = withLeader(async (request, member, leader, context) => {
  const { id } = await context.params;
  if (!isId(id)) return fail(404, "That report couldn't be found.");
  const body = await readJson(request);
  const action = ["actioned", "dismissed", "reopen"].includes(body?.action) ? body.action : null;
  if (!action) return fail(422, "Choose what to do with the report.");
  const status = action === "reopen" ? "open" : action;
  const a = areaOf(leader);
  const [row] = await db()`
    update member_reports r set status = ${status},
      reviewed_at = case when ${status} = 'open' then null else now() end,
      reviewed_by_member = case when ${status} = 'open' then null else ${member.id}::bigint end
    from members m
    where r.id = ${id} and m.id = r.reported_id
      and (${a.state}::text is null or m.data->>'state' = ${a.state})
      and (${a.lga}::text is null or m.data->>'lga' = ${a.lga})
      and (${a.wardCode}::text is null or m.data->>'wardCode' = ${a.wardCode}) and (${a.puCode}::text is null or m.data->>'pollingUnitCode' = ${a.puCode})
    returning r.id, r.reported_id`;
  if (!row) return fail(404, "That report isn't in your area.");
  await logLeader(member.id, `report.${action}`, row.reported_id, { report: String(row.id) });
  return reply({ id: String(row.id), status });
}, "moderate");
