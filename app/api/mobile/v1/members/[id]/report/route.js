import { db } from "@/lib/db";
import { alertLeaders } from "@/lib/leaders";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit, readJson, text } from "@/lib/submissions";

const REASONS = ["harassment", "spam", "impersonation", "hate", "violence", "other"];

/**
 * POST /members/:id/report { reason, details, threadId }: queues a report
 * about a member for coordinators. The reported member is never told, and a
 * member can't stack reports against the same person while one is open.
 */
export const POST = withMember(async (request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That member couldn't be found.");
  if (String(id) === String(member.id)) return fail(422, "You can't report yourself.");
  if (await overLimit(`report-member:${member.id}`, { limit: 10, windowMs: 24 * 60 * 60 * 1000 })) {
    return fail(429, "You've sent several reports today. Coordinators will review them.");
  }
  const body = await readJson(request);
  const reason = REASONS.includes(body?.reason) ? body.reason : null;
  if (!reason) return fail(422, "Choose a reason.");
  const details = text(body?.details, 1000);
  if (reason === "other" && details.length < 5) return fail(422, "Tell us briefly what happened.", { errors: { details: "Add a few words." } });
  const threadId = /^\d+$/.test(String(body?.threadId ?? "")) ? String(body.threadId) : null;

  const [target] = await db()`select id from members where id = ${id}`;
  if (!target) return fail(404, "That member couldn't be found.");
  const [made] = await db()`
    insert into member_reports (reporter_id, reported_id, reason, details, thread_id)
    values (${member.id}, ${id}, ${reason}, ${details}, ${threadId})
    on conflict do nothing returning id`;
  if (made) {
    const [reported] = await db()`select id, data from members where id = ${id}`;
    const where = reported.data?.ward ? `${reported.data.ward} Ward` : "your area";
    await alertLeaders(reported, { body: `A member in ${where} was reported (${reason}). Review it under Moderate.`, target: "lead-reports", reach: "local" });
  }
  // An open report already exists: answer as if accepted, without a duplicate.
  return reply({ ok: true, duplicate: !made }, made ? 201 : 200);
});
