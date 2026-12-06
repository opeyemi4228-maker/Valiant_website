/**
 * Each member's own bank account numbers (Monnify reserved accounts).
 *
 *  - One account per member per Monnify contract. Sandbox and live have
 *    different contract codes, so a test number can never show as a live one.
 *  - Monnify requires an ID. We use the NIN alone, which is passed on once and
 *    never stored or logged here: we keep only when it was agreed to. (kyc_bvn
 *    marks accounts opened before BVN was dropped.)
 *  - Money is credited once per Monnify transaction, whether the webhook or
 *    the recovery check sees it first. Both use the same ledger reference.
 */

import "server-only";
import { db } from "@/lib/db";
import {
  closeReservedAccount, createReservedAccount, monnifyReady, reservedAccountDetails,
  reservedTransactions, transactionDetails, updateReservedKyc,
} from "@/lib/monnify";
import { creditOnce, kobo, memberEmail } from "@/lib/wallet";

const contract = () => process.env.MONNIFY_CONTRACT_CODE || "";
const PAID = new Set(["PAID", "OVERPAID"]);
const PAGE = 50;
const MAX_PAGES = 20;

/** Provider messages may repeat what we sent, so ID numbers are taken out before logging. */
export const redact = (message) => String(message ?? "").replace(/\d{10,}/g, "[number]");

export async function accountFor(memberId) {
  const [row] = await db()`select * from reserved_accounts where member_id = ${memberId} and contract_code = ${contract()}`;
  return row ?? null;
}

/** What the app shows: the numbers, or that an ID is still needed. */
export function accountView(row) {
  const numbers = (row?.accounts ?? []).map((a) => ({ bankName: a.bankName, accountNumber: a.accountNumber, accountName: a.accountName }));
  return {
    accounts: numbers,
    account: {
      status: numbers.length ? "active" : monnifyReady() ? "needs_id" : "unavailable",
      hasNin: Boolean(row?.kyc_nin),
    },
  };
}

/**
 * Opens the member's account with their NIN. Safe to repeat and safe if two taps race:
 * Monnify refuses a second account under the same reference.
 */
export async function activateAccount(member, nin) {
  const reference = `wallet_${member.id}`;
  const name = member.data?.name || `Valiant ${member.reference}`;
  const email = memberEmail(member);
  let made = null;
  let refused = null;
  if (!(await accountFor(member.id))) {
    try {
      made = await createReservedAccount({ accountReference: reference, accountName: name, customerEmail: email, customerName: name, nin });
    } catch (error) {
      // A second tap, or an earlier attempt whose answer we lost, may already
      // have opened it. If Monnify has no such account, the first error stands.
      refused = error;
    }
  }
  if (!made) {
    const existing = await reservedAccountDetails(reference).catch((error) => {
      throw refused ?? error;
    });
    if (String(existing.customerEmail ?? "").toLowerCase() !== email.toLowerCase()) throw new Error("Reserved account belongs to a different customer");
    // Monnify may refuse an ID the account already holds, so link only a new one.
    if (existing.nin === nin) made = existing;
    else {
      await updateReservedKyc(reference, { nin });
      made = await reservedAccountDetails(reference);
    }
  }
  if (made.accountReference !== reference || !made.accounts.length) throw new Error("Monnify returned no account number");
  const [row] = await db()`
    insert into reserved_accounts (member_id, contract_code, account_reference, accounts, kyc_nin, consented_at)
    values (${member.id}, ${contract()}, ${reference}, ${JSON.stringify(made.accounts)}::jsonb, true, now())
    on conflict (member_id, contract_code) do update set
      accounts = case when jsonb_array_length(excluded.accounts) >= jsonb_array_length(reserved_accounts.accounts)
        then excluded.accounts else reserved_accounts.accounts end,
      consented_at = now(),
      kyc_nin = true
    returning *`;
  return row;
}

/**
 * Credits one transfer, once. Answers { memberId, amountKobo } when money was
 * added. A transfer to an account with no member is written to the ledger as
 * failed, so staff can trace and return it.
 */
export async function creditTransfer(t) {
  const amountKobo = kobo(Number(t.amountPaid));
  const providerRef = t.transactionReference;
  const accountReference = t.product?.reference;
  if (!providerRef || !accountReference || !Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw new Error("Reserved account transfer is incomplete");
  if (t.paymentStatus && !PAID.has(t.paymentStatus)) return null;
  const currency = t.currencyCode ?? t.currency;
  if (currency && currency !== "NGN") throw new Error("Reserved account transfer is not in naira");
  const reference = `rsv_${providerRef}`;
  const detail = { via: "bank transfer", from: t.paymentSourceInformation?.[0]?.accountName ?? null };
  const [account] = await db()`select member_id from reserved_accounts where account_reference = ${accountReference} and contract_code = ${contract()}`;
  if (!account) {
    console.error("[monnify] transfer with no member:", providerRef);
    await db()`insert into wallet_ledger (member_id, kind, amount_kobo, status, reference, provider_ref, detail, settled_at)
      values (null, 'deposit', ${amountKobo}, 'failed', ${reference}, ${providerRef}, ${JSON.stringify({ ...detail, reason: "UNMATCHED_ACCOUNT", accountReference })}::jsonb, now())
      on conflict (reference) do nothing`;
    return null;
  }
  const done = await creditOnce(account.member_id, { kind: "deposit", amountKobo, reference, providerRef, detail });
  return done ? { memberId: account.member_id, amountKobo } : null;
}

/**
 * Finds transfers to one account that no webhook told us about. The list only
 * says where to look: each one is fetched by its own reference and must match
 * this account before it is credited. Answers the credits made.
 */
export async function reconcileAccount(row) {
  const credits = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await reservedTransactions(row.account_reference, page, PAGE);
    const refs = (body.content ?? [])
      .filter((t) => t.transactionReference && (!t.paymentStatus || PAID.has(t.paymentStatus)))
      .map((t) => t.transactionReference);
    const keys = refs.map((r) => `rsv_${r}`);
    const known = refs.length ? await db()`select reference from wallet_ledger where reference = any(${keys}::text[])` : [];
    const seen = new Set(known.map((k) => k.reference));
    for (const ref of new Set(refs)) {
      if (seen.has(`rsv_${ref}`)) continue;
      const t = await transactionDetails(ref);
      if (t.transactionReference !== ref || t.product?.type !== "RESERVED_ACCOUNT" || t.product?.reference !== row.account_reference || !PAID.has(t.paymentStatus)) {
        throw new Error(`Transfer ${ref} does not match its account`);
      }
      const done = await creditTransfer(t);
      if (done) credits.push(done);
    }
    if (body.last !== false) return credits;
  }
  console.error("[monnify] more transfers than one check reads:", row.account_reference);
  return credits;
}

/** Claims the accounts checked longest ago, so overlapping runs never do the same work. */
export const claimForCheck = (limit) => db()`
  update reserved_accounts set checked_at = now()
  where contract_code = ${contract()} and member_id in (
    select member_id from reserved_accounts where contract_code = ${contract()}
      and (checked_at is null or checked_at < now() - interval '10 minutes')
    order by checked_at nulls first limit ${limit} for update skip locked)
  returning *`;

/** One member's account, at most once every two minutes. */
export async function claimMemberCheck(memberId) {
  const [row] = await db()`update reserved_accounts set checked_at = now()
    where member_id = ${memberId} and contract_code = ${contract()}
      and (checked_at is null or checked_at < now() - interval '2 minutes') returning *`;
  return row ?? null;
}

/** Before a membership is deleted: closes the number. Answers false if Monnify must be asked again by hand. */
export async function closeAccount(memberId) {
  const row = await accountFor(memberId);
  if (!row) return true;
  try {
    await closeReservedAccount(row.account_reference);
    return true;
  } catch (error) {
    console.error("[monnify] close account failed:", redact(error.message));
    return false;
  }
}
