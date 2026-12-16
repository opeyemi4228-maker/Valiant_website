import { cronAuthorized } from "@/lib/cron";
import { db } from "@/lib/db";
import { notify } from "@/lib/feed";
import { meetingInvitees } from "@/lib/meetings";

const BUDGET_MS = 45_000;

/**
 * Meeting reminders. Vercel Cron calls this every 15 minutes (vercel.json).
 * About an hour before a meeting or gathering starts, everyone it invites is
 * reminded once: every leader a meeting invites (unless they said no), and
 * everyone who said they'd come to a gathering. A video meeting's reminder
 * says its room opens 30 minutes before. Changing the time resets it.
 */
export async function GET(request) {
  if (!cronAuthorized(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const started = Date.now();
  // Claimed first, so two overlapping runs never remind twice.
  const due = await db()`update meetings set reminded_at = now()
    where id in (select id from meetings
      where cancelled_at is null and reminded_at is null
        and starts_at > now() and starts_at <= now() + interval '75 minutes'
      order by starts_at limit 50)
    returning *`;
  let told = 0;
  for (const row of due) {
    if (Date.now() - started >= BUDGET_MS) {
      // Out of time: put the rest back for the next run.
      await db()`update meetings set reminded_at = null where id = ${row.id}`;
      continue;
    }
    const when = new Intl.DateTimeFormat("en-GB", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Lagos" }).format(new Date(row.starts_at));
    const where = row.mode === "room" ? "in the Valiant app. The room is open now: tap to join" : row.mode === "online" ? "online" : `at ${row.location}`;
    const body = `Reminder: ${row.title} starts at ${when}, ${where}.`;
    for (const id of await meetingInvitees(row)) {
      await notify(id, { type: "system", body, target: `meeting:${row.id}` });
      told += 1;
    }
  }
  return Response.json({ meetings: due.length, told });
}
