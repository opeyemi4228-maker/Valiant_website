/**
 * The member wallet and monthly dues, ported from the Valiant platform.
 *
 * Rules every function here keeps:
 *  - Money is kobo, as whole numbers. Naira only at the edges.
 *  - A balance changes only in the same SQL statement that writes its
 *    ledger row, so the two can never disagree.
 *  - Every movement has our own unique reference, so a retried request or a
 *    webhook delivered twice can never move money twice.
 */

import "server-only";
import { db } from "@/lib/db";

/** Monthly dues in naira by membership category (handbook §4.1). 0 = no dues. */
export const DUES_BY_CATEGORY = { student: 0, regular: 2000, professional: 10000, diaspora: 0, honorary: 0, institutional: 0 };

/** Handbook §7.3, in basis points: ward 50%, LGA 20%, state 20%, national 10%. */
export const SPLIT_BP = { ward: 5000, lga: 2000, state: 2000, national: 1000 };
const ORDER = ["ward", "lga", "state", "national"];
if (ORDER.reduce((n, l) => n + SPLIT_BP[l], 0) !== 10000) throw new Error("Dues split must sum to 100%.");

/** Dues fall due on this day of each month. */
export const DUE_DAY = 28;

/** Withdrawals: ₦500 to ₦500,000 each. Deposits start at ₦100. */
export const WITHDRAW_MIN = 500;
export const WITHDRAW_MAX = 500_000;
export const DEPOSIT_MIN = 100;

/** Monnify needs an email; members sign up by phone, so each gets a stable address on our domain. */
export const memberEmail = (member) => `member-${member.id}@members.valiants.me`;

export const kobo = (naira) => Math.round(naira * 100);
export const naira = (k) => Number(k) / 100;

export function categoryOf(member) {
  const c = member.data?.category;
  return c && c in DUES_BY_CATEGORY ? c : "regular";
}

export const duesKobo = (member) => kobo(DUES_BY_CATEGORY[categoryOf(member)] ?? 0);

/** Splits an amount (kobo) by SPLIT_BP with nothing lost or invented: the rounding remainder goes to the ward. */
export function computeShares(amountKobo) {
  const shares = {};
  let given = 0;
  for (const level of ORDER) {
    shares[level] = Math.floor((amountKobo * SPLIT_BP[level]) / 10000);
    given += shares[level];
  }
  shares.ward += amountKobo - given;
  return shares;
}

/** "2026-11", in Lagos time, so a payment at 00:30 on the 1st counts for the new month. */
export function periodOf(date = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit" }).formatToParts(date);
  return `${p.find((x) => x.type === "year").value}-${p.find((x) => x.type === "month").value}`;
}

export const periodLabel = (period) =>
  new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${period}-15T00:00:00Z`));

const prevPeriod = (period) => {
  const [y, m] = period.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

/** Where the member's shares go: their ward, LGA, state and the national treasury. */
export function placesForSplit(member) {
  const d = member.data ?? {};
  return {
    ward: d.wardCode || null,
    lga: d.state && d.lga ? `${d.state}|${d.lga}` : null,
    state: d.state || null,
    national: "NG",
  };
}

export async function balanceOf(memberId) {
  const [w] = await db()`select balance_kobo from wallets where member_id = ${memberId}`;
  return Number(w?.balance_kobo ?? 0);
}

/**
 * Credits a payment that was recorded as pending (a checkout deposit), once.
 * Answers the new balance, or null if it was already settled or never existed.
 */
export async function settleDeposit(reference, paidKobo, providerRef = null) {
  if (!Number.isSafeInteger(paidKobo) || paidKobo <= 0) throw new Error("Invalid deposit amount");
  const [row] = await db()`
    with led as (
      update wallet_ledger set status = 'success', settled_at = now(), amount_kobo = ${paidKobo}, provider_ref = coalesce(${providerRef}, provider_ref)
      where reference = ${reference} and kind = 'deposit' and status in ('pending', 'failed')
      returning member_id, amount_kobo
    )
    insert into wallets (member_id, balance_kobo)
    select member_id, amount_kobo from led where member_id is not null
    on conflict (member_id) do update set balance_kobo = wallets.balance_kobo + excluded.balance_kobo, updated_at = now()
    returning member_id, balance_kobo`;
  return row ?? null;
}

/**
 * Credits money that arrived without a pending row first: a bank transfer
 * to the member's reserved account, or a reward. `reference` makes it once-only.
 */
export async function creditOnce(memberId, { kind, amountKobo, reference, providerRef = null, detail = {} }) {
  const [row] = await db()`
    with led as (
      insert into wallet_ledger (member_id, kind, amount_kobo, status, reference, provider_ref, detail, settled_at)
      values (${memberId}, ${kind}, ${amountKobo}, 'success', ${reference}, ${providerRef}, ${JSON.stringify(detail)}::jsonb, now())
      on conflict (reference) do nothing
      returning member_id, amount_kobo
    )
    insert into wallets (member_id, balance_kobo)
    select member_id, amount_kobo from led
    on conflict (member_id) do update set balance_kobo = wallets.balance_kobo + excluded.balance_kobo, updated_at = now()
    returning balance_kobo`;
  return row ?? null;
}

export async function markFailed(reference, reason) {
  await db()`update wallet_ledger set status = 'failed', settled_at = now(), detail = detail || ${JSON.stringify({ reason })}::jsonb
    where reference = ${reference} and status = 'pending' and kind = 'deposit'`;
}

/**
 * Takes a withdrawal out of the balance and records it as pending, only if
 * the balance covers it. Answers the new balance, or null if it doesn't.
 */
export async function holdWithdrawal(memberId, { amountKobo, reference, detail }) {
  const [row] = await db()`
    with w as (
      update wallets set balance_kobo = balance_kobo - ${amountKobo}, updated_at = now()
      where member_id = ${memberId} and balance_kobo >= ${amountKobo}
      returning balance_kobo
    ), led as (
      insert into wallet_ledger (member_id, kind, amount_kobo, status, reference, detail)
      select ${memberId}, 'withdrawal', ${-amountKobo}, 'pending', ${reference}, ${JSON.stringify(detail)}::jsonb from w
      returning id
    )
    select (select balance_kobo from w) as balance_kobo, (select id from led) as id`;
  return row?.id ? Number(row.balance_kobo) : null;
}

/** Settles a withdrawal: success keeps the money out; failure puts it back, once. */
export async function settleWithdrawal(reference, outcome, reason = null) {
  if (!["success", "failed", "reversed"].includes(outcome)) throw new Error("Invalid withdrawal outcome");
  if (outcome === "success") {
    await db()`update wallet_ledger set status = 'success', settled_at = now() where reference = ${reference} and kind = 'withdrawal' and status = 'pending'`;
    return;
  }
  await db()`
    with led as (
      update wallet_ledger set status = 'failed', settled_at = now(), detail = detail || ${JSON.stringify({ reason, outcome })}::jsonb
      where reference = ${reference} and kind = 'withdrawal'
        and (status = 'pending' or (${outcome} = 'reversed' and status = 'success'))
      returning member_id, -amount_kobo as back
    )
    update wallets set balance_kobo = wallets.balance_kobo + led.back, updated_at = now()
    from led where wallets.member_id = led.member_id`;
}

/**
 * Pays this month's dues from the wallet in one statement: takes the money,
 * writes the ledger and the charge, and adds each share to its treasury.
 * Answers { status: 'paid' | 'already' | 'short' | 'free', ... }.
 */
export async function payDues(member) {
  const amount = duesKobo(member);
  const period = periodOf();
  if (!amount) return { status: "free", period };
  const shares = computeShares(amount);
  const places = placesForSplit(member);
  const levels = ORDER.filter((l) => places[l]);
  // A member without a ward/LGA on file: those shares go to the next level up that exists.
  const keyed = levels.map((l) => [l, places[l], shares[l]]);
  const missing = ORDER.filter((l) => !places[l]).reduce((n, l) => n + shares[l], 0);
  if (missing) keyed[keyed.length - 1][2] += missing;
  const reference = `dues_${member.id}_${period}`;
  try {
    const [row] = await db()`
      with paid as (
        select 1 from dues_charges where member_id = ${member.id} and period = ${period}
      ), w as (
        update wallets set balance_kobo = balance_kobo - ${amount}, updated_at = now()
        where member_id = ${member.id} and balance_kobo >= ${amount} and not exists (select 1 from paid)
        returning balance_kobo
      ), led as (
        insert into wallet_ledger (member_id, kind, amount_kobo, status, reference, detail, settled_at)
        select ${member.id}, 'dues', ${-amount}, 'success', ${reference}, ${JSON.stringify({ period, shares })}::jsonb, now() from w
        returning reference
      ), charge as (
        insert into dues_charges (member_id, period, amount_kobo, shares, ward_code, lga_key, state, ledger_ref)
        select ${member.id}, ${period}, ${amount}, ${JSON.stringify(shares)}::jsonb, ${places.ward}, ${places.lga}, ${places.state}, reference from led
        returning id
      ), tre as (
        insert into treasuries (level, place_key, balance_kobo)
        select l, k, v from unnest(${keyed.map((k) => k[0])}::text[], ${keyed.map((k) => k[1])}::text[], ${keyed.map((k) => k[2])}::bigint[]) as s(l, k, v)
        where exists (select 1 from charge)
        on conflict (level, place_key) do update set balance_kobo = treasuries.balance_kobo + excluded.balance_kobo, updated_at = now()
      )
      select exists (select 1 from paid) as already, (select balance_kobo from w) as balance_kobo, (select id from charge) as charge_id`;
    if (row.already) return { status: "already", period };
    if (!row.charge_id) return { status: "short", period, amount };
    return { status: "paid", period, amount, shares, reference, balance: Number(row.balance_kobo), chargeId: String(row.charge_id) };
  } catch (error) {
    // Two taps at once: the second loses the race on (member_id, period).
    if (error?.code === "23505") return { status: "already", period };
    throw error;
  }
}

/** Months in a row the member has paid, counting back from this month (or last, if this month isn't paid yet). */
export async function duesStreak(memberId) {
  const rows = await db()`select period from dues_charges where member_id = ${memberId} order by period desc limit 36`;
  const paid = new Set(rows.map((r) => r.period));
  let p = periodOf();
  if (!paid.has(p)) p = prevPeriod(p);
  let n = 0;
  while (paid.has(p)) {
    n += 1;
    p = prevPeriod(p);
  }
  return n;
}

/** The ward's treasury and how many members it serves, for the receipt's "your ward received" line. */
export async function wardTreasury(member) {
  const key = member.data?.wardCode;
  if (!key) return null;
  const [[t], [m]] = await Promise.all([
    db()`select balance_kobo from treasuries where level = 'ward' and place_key = ${key}`,
    db()`select count(*)::int as n from members where data->>'wardCode' = ${key}`,
  ]);
  return { balance: naira(t?.balance_kobo ?? 0), members: m.n };
}

export function ledgerView(r) {
  return {
    id: String(r.id),
    kind: r.kind,
    amount: naira(r.amount_kobo),
    status: r.status,
    reference: r.reference,
    detail: r.detail ?? {},
    createdAt: new Date(r.created_at).toISOString(),
  };
}
