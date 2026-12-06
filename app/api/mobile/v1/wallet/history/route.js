import { db } from "@/lib/db";
import { reply, withMember } from "@/lib/mobile-api";
import { ledgerView } from "@/lib/wallet";

const PAGE = 15;

/** GET /wallet/history?before=<entryId>: every wallet movement, newest first, 15 at a time. */
export const GET = withMember(async (request, member) => {
  const before = new URL(request.url).searchParams.get("before");
  const cursor = /^\d+$/.test(before ?? "") ? before : null;
  const rows = await db()`
    select * from wallet_ledger
    where member_id = ${member.id} and (${cursor}::bigint is null or id < ${cursor}::bigint)
    order by id desc limit ${PAGE + 1}`;
  const page = rows.slice(0, PAGE);
  return reply({ entries: page.map(ledgerView), next: rows.length > PAGE ? String(page[page.length - 1].id) : null });
});
