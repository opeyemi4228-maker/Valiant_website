/**
 * Monnify, the Nigerian payment gateway, ported from the Valiant platform:
 * hosted checkout deposits, dedicated (reserved) account numbers, payouts
 * and webhook signatures.
 *
 * Payout requests use Monnify v2 and the verified destination account name.
 * Payouts are held for an
 * OTP in the Monnify dashboard unless Monnify support turns 2FA off for the
 * disbursement wallet.
 *
 * Env: MONNIFY_API_KEY, MONNIFY_SECRET_KEY, MONNIFY_CONTRACT_CODE,
 * MONNIFY_BASE_URL (sandbox: https://sandbox.monnify.com), MONNIFY_DISBURSEMENT_ACCOUNT.
 */

import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

export class MonnifyError extends Error {
  constructor(message, responseCode) {
    super(message);
    this.name = "MonnifyError";
    this.responseCode = responseCode;
  }
}

/**
 * Test money must never reach real wallets: on the live site (Vercel
 * production) sandbox keys or the sandbox address switch payments off.
 */
const safeEnvironment = () =>
  process.env.VERCEL_ENV !== "production" ||
  (base() === "https://api.monnify.com" && !process.env.MONNIFY_API_KEY?.startsWith("MK_TEST_"));

/** True once the keys are set. Until then the wallet shows dues and balance, and says payments are coming. */
export const monnifyReady = () =>
  Boolean(process.env.MONNIFY_API_KEY && process.env.MONNIFY_SECRET_KEY && process.env.MONNIFY_CONTRACT_CODE) && safeEnvironment();

export const payoutsReady = () => monnifyReady() && Boolean(process.env.MONNIFY_DISBURSEMENT_ACCOUNT) && process.env.MONNIFY_PAYOUTS_ENABLED === "true";

const base = () => (process.env.MONNIFY_BASE_URL || (process.env.NODE_ENV === "production" ? "https://api.monnify.com" : "https://sandbox.monnify.com")).replace(/\/$/, "");

let cached = null;

async function token() {
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const basic = Buffer.from(`${process.env.MONNIFY_API_KEY}:${process.env.MONNIFY_SECRET_KEY}`).toString("base64");
  const res = await fetch(`${base()}/api/v1/auth/login`, { method: "POST", headers: { Authorization: `Basic ${basic}` }, signal: AbortSignal.timeout(15_000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.requestSuccessful) throw new MonnifyError(json.responseMessage || "Monnify sign-in failed", json.responseCode);
  cached = { value: json.responseBody.accessToken, expiresAt: Date.now() + Math.max(0, (json.responseBody.expiresIn - 60) * 1000) };
  return cached.value;
}

async function call(path, init = {}, retried = false) {
  const res = await fetch(`${base()}${path}`, {
    ...init,
    signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}`, ...init.headers },
  });
  // A token Monnify revoked early: sign in again once. A 401 means the request was refused, so nothing ran.
  if (res.status === 401 && !retried) {
    cached = null;
    return call(path, init, true);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.requestSuccessful) throw new MonnifyError(json.responseMessage || `Monnify request failed: ${path}`, json.responseCode);
  return json.responseBody;
}

/** Starts a hosted-checkout deposit. `reference` is our own idempotency key. */
export function initializeTransaction({ amountNaira, reference, customerEmail, customerName, description, redirectUrl }) {
  return call("/api/v1/merchant/transactions/init-transaction", {
    method: "POST",
    body: JSON.stringify({
      amount: amountNaira,
      customerName,
      customerEmail,
      paymentReference: reference,
      paymentDescription: description,
      currencyCode: "NGN",
      contractCode: process.env.MONNIFY_CONTRACT_CODE,
      redirectUrl,
      paymentMethods: ["CARD", "ACCOUNT_TRANSFER", "USSD"],
    }),
  });
}

/** The server's own check of a payment. Never trust a phone that says "I paid". */
export const transactionStatus = (reference) =>
  call(`/api/v1/merchant/transactions/query?paymentReference=${encodeURIComponent(reference)}`);

export const listBanks = () => call("/api/v1/banks");

/** Looks up the name on a bank account before any money is sent to it. */
export const validateAccount = (accountNumber, bankCode) =>
  call(`/api/v1/disbursements/account/validate?accountNumber=${encodeURIComponent(accountNumber)}&bankCode=${encodeURIComponent(bankCode)}`);

export function transferSingle({ amountNaira, reference, narration, bankCode, accountNumber, accountName }) {
  return call("/api/v2/disbursements/single", {
    method: "POST",
    body: JSON.stringify({
      amount: amountNaira,
      reference,
      narration,
      destinationBankCode: bankCode,
      destinationAccountNumber: accountNumber,
      destinationAccountName: accountName,
      currency: "NGN",
      sourceAccountNumber: process.env.MONNIFY_DISBURSEMENT_ACCOUNT,
    }),
  });
}

function shapeReserved(body, fallbackName) {
  const accounts = body.accounts?.length
    ? body.accounts
    : body.accountNumber
      ? [{ accountNumber: body.accountNumber, accountName: body.accountName ?? fallbackName, bankName: body.bankName ?? "", bankCode: body.bankCode ?? "" }]
      : [];
  return { accountReference: body.accountReference, accounts };
}

/** A permanent account number the member can fund by ordinary bank transfer. */
export async function createReservedAccount({ accountReference, accountName, customerEmail, customerName, nin }) {
  const body = await call("/api/v2/bank-transfer/reserved-accounts", {
    method: "POST",
    body: JSON.stringify({
      accountReference,
      accountName: accountName.slice(0, 100),
      currencyCode: "NGN",
      contractCode: process.env.MONNIFY_CONTRACT_CODE,
      customerEmail,
      customerName: customerName.slice(0, 100),
      getAllAvailableBanks: true,
      nin,
    }),
  });
  return shapeReserved(body, accountName);
}

const reservedPath = (reference) => encodeURIComponent(reference);

export async function reservedAccountDetails(reference) {
  const body = await call(`/api/v2/bank-transfer/reserved-accounts/${reservedPath(reference)}`);
  return { ...shapeReserved(body, body.accountName), customerEmail: body.customerEmail, nin: body.nin };
}

/** Links a NIN to an account that exists. Monnify then names the account after the ID's owner. */
export const updateReservedKyc = (reference, { nin }) =>
  call(`/api/v1/bank-transfer/reserved-accounts/${reservedPath(reference)}/kyc-info`, {
    method: "PUT",
    body: JSON.stringify({ nin }),
  });

export const reservedTransactions = (reference, page, size) =>
  call(`/api/v1/bank-transfer/reserved-accounts/transactions?accountReference=${reservedPath(reference)}&page=${page}&size=${size}`);

/** One payment by Monnify's own reference. */
export const transactionDetails = (transactionReference) => call(`/api/v2/transactions/${encodeURIComponent(transactionReference)}`);

export const closeReservedAccount = (reference) =>
  call(`/api/v1/bank-transfer/reserved-accounts/reference/${reservedPath(reference)}`, { method: "DELETE" });

/** Monnify signs each webhook with HMAC-SHA512 of the raw body, keyed by the secret key. */
export function verifySignature(rawBody, header) {
  if (!header || !process.env.MONNIFY_SECRET_KEY || !safeEnvironment()) return false;
  const expected = Buffer.from(createHmac("sha512", process.env.MONNIFY_SECRET_KEY).update(rawBody).digest("hex"));
  const got = Buffer.from(header);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

export const transferStatus = (reference) =>
  call(`/api/v2/disbursements/single/summary?reference=${encodeURIComponent(reference)}`);
