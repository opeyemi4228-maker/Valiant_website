import { operation, operationReference } from "@/lib/payment-operation";
import { causeScopes, causeView } from "@/lib/causes";
import { db } from "@/lib/db";
import { fail, reply, withMember } from "@/lib/mobile-api";
import { overLimit, readJson } from "@/lib/submissions";
import { balanceOf, kobo, naira } from "@/lib/wallet";

const MIN = 100;
const MAX = 1_000_000;

/**
 * POST /causes/:id { amount }: gives from the wallet to a cause, in one
 * statement: takes the money, writes the ledger and the gift, and adds it
 * to the cause's total. Answers the cause's new numbers and the balance.
 */
export const POST = withMember(async (request, member, context) => {
  const { id } = await context.params;
  if (!/^\d+$/.test(id)) return fail(404, "That cause has closed.");
  const amount = Number((await readJson(request))?.amount);
  if (!Number.isSafeInteger(amount) || amount < MIN || amount > MAX) {
    return fail(422, `Give between ₦${MIN.toLocaleString("en-NG")} and ₦${MAX.toLocaleString("en-NG")}.`);
  }
  const k = kobo(amount);
  const { levels, keys } = causeScopes(member);
  const reference = operationReference(request, member.id, "gift");
  if (!reference) return fail(400, "Send an Idempotency-Key of 16 to 128 letters, digits, underscores or hyphens.");
  const replay = async (previous) => {
    if (Number(previous.amount_kobo) !== -k || String(previous.detail.causeId) !== String(id)) return fail(409, "This Idempotency-Key was used for a different gift.");
    const [cause] = await db()`select c.*, (select coalesce(sum(amount_kobo), 0) from cause_gifts where cause_id = c.id and member_id = ${member.id}) as given from causes c where c.id = ${id}`;
    return reply({ reference, cause: cause ? causeView(cause) : null, balance: naira(await balanceOf(member.id)) });
  };
  const previous = await operation(reference, member.id);
  if (previous) return replay(previous);
  if (await overLimit(`give:${member.id}`, { limit: 10, windowMs: 10 * 60 * 1000 })) return fail(429, "Please wait a moment before giving again.");
  let row;
  try {
  [row] = await db()`
    with c as (
      select c.id, c.title from causes c
      join unnest(${levels}::text[], ${keys}::text[]) as s(level, place_key) on c.level = s.level and c.place_key = s.place_key
      where c.id = ${id} and c.active and (c.ends_at is null or c.ends_at > now())
    ), first_gift as (
      select not exists (select 1 from cause_gifts where cause_id = ${id} and member_id = ${member.id}) as yes
    ), w as (
      update wallets set balance_kobo = balance_kobo - ${k}, updated_at = now()
      where member_id = ${member.id} and balance_kobo >= ${k} and exists (select 1 from c)
      returning balance_kobo
    ), led as (
      insert into wallet_ledger (member_id, kind, amount_kobo, status, reference, detail, settled_at)
      select ${member.id}, 'gift', ${-k}, 'success', ${reference}, jsonb_build_object('cause', (select title from c), 'causeId', ${id}::bigint), now() from w
      returning reference
    ), gift as (
      insert into cause_gifts (cause_id, member_id, amount_kobo, ledger_ref)
      select ${id}, ${member.id}, ${k}, reference from led returning id
    ), total as (
      update causes set raised_kobo = raised_kobo + ${k},
        donors = donors + case when (select yes from first_gift) then 1 else 0 end
      where id = ${id} and exists (select 1 from gift)
      returning *
    )
    select exists (select 1 from c) as open, (select balance_kobo from w) as balance, (select row_to_json(total) from total) as cause`;
  } catch (error) {
    if (error.code !== "23505") throw error;
    const winner = await operation(reference, member.id);
    if (!winner) throw error;
    return replay(winner);
  }
  if (!row.open) return fail(404, "That cause has closed.");
  if (!row.cause) {
    const winner = await operation(reference, member.id);
    return winner ? replay(winner) : fail(402, "Your wallet balance is lower than that amount.", { code: "insufficient" });
  }
  const [mine] = await db()`select coalesce(sum(amount_kobo), 0) as given from cause_gifts where cause_id = ${id} and member_id = ${member.id}`;
  return reply({ reference, cause: causeView({ ...row.cause, given: mine.given }), balance: naira(row.balance) });
});
