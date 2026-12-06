/**
 * Prembly (https://prembly.com), which looks a NIN up in NIMC's register.
 *
 * POST /api/v1/verification/api/nin/ { number_nin }, with the secret key in
 * X-API-Key. This is the full "National Identity Number" product: the basic
 * one does not promise the linked phone. Codes: 00 found, 01 no such record,
 * 02 service down, 03 wallet empty. Sandbox and live share one address; the
 * key decides which it is.
 *
 * The record also holds a photo, home address, next of kin and more. Only the
 * fields returned below are read, and nothing is logged.
 *
 * Env: PREMBLY_SECRET_KEY (server only).
 */

import "server-only";

const URL_NIN = "https://api.prembly.com/api/v1/verification/api/nin/";

const key = () => process.env.PREMBLY_SECRET_KEY?.trim() || "";

/** Sandbox keys answer with made-up people. */
export const premblySandbox = () => key().startsWith("test_");

/** Test answers must never verify real members: on the live site a sandbox key switches checks off. */
export const premblyReady = () => Boolean(key()) && !(process.env.VERCEL_ENV === "production" && premblySandbox());

/** "23-05-1999" (or 1999-05-23) as "1999-05-23", or null if it isn't a real date. */
export function isoBirthdate(value) {
  const s = String(value ?? "").trim();
  const m = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(s);
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : null;
}

/**
 * Returns { status: "found", firstname, middlename, surname, birthdate, phone,
 * state, lga, occupation } (the last four "" when NIMC has none), { status: "not_found" }
 * or { status: "unavailable" }. Anything unexpected is "unavailable", never found.
 */
export async function lookupNin(nin) {
  if (!premblyReady()) return { status: "unavailable" };
  let res, body;
  try {
    res = await fetch(URL_NIN, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": key() },
      body: JSON.stringify({ number_nin: nin }),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    body = await res.json();
  } catch (error) {
    console.error("[prembly] NIN check did not complete:", error?.name ?? "error");
    return { status: "unavailable" };
  }

  const code = String(body?.response_code ?? "");
  const verdict = body?.verification?.status;
  // A refusal of our key or account says nothing about the member's NIN.
  if (![401, 402, 403, 429].includes(res.status) && res.status < 500 && (code === "01" || verdict === "NOT-VERIFIED")) return { status: "not_found" };
  if (!res.ok || body?.status !== true || code !== "00" || (verdict !== undefined && verdict !== "VERIFIED")) {
    console.error(`[prembly] NIN check unavailable: HTTP ${res.status}, code ${/^\w{1,4}$/.test(code) ? code : "none"}`);
    return { status: "unavailable" };
  }

  const d = body.data;
  const str = (v) => (typeof v === "string" ? v.trim().slice(0, 80) : "");
  const birthdate = isoBirthdate(d?.birthdate);
  if (typeof d?.firstname !== "string" || !d.firstname.trim() || typeof d?.surname !== "string" || !d.surname.trim() || !birthdate) {
    console.error("[prembly] NIN record came back incomplete");
    return { status: "unavailable" };
  }
  // The record must be for the NIN asked about (the sandbox always answers with its own).
  if (!premblySandbox() && d.nin != null && String(d.nin).replace(/\D/g, "").padStart(11, "0") !== nin) {
    console.error("[prembly] NIN record is for another number");
    return { status: "unavailable" };
  }
  // Sent as a number (8031234567) or as text (0803..., +234803...): the last ten digits are the line.
  const digits = String(d.telephoneno ?? "").replace(/\D/g, "");
  const phone = /^(0|234|2340)?[789][01]\d{8}$/.test(digits) ? `+234${digits.slice(-10)}` : "";
  return {
    status: "found",
    firstname: str(d.firstname),
    middlename: str(d.middlename),
    surname: str(d.surname),
    birthdate,
    phone,
    state: str(d.residence_state),
    lga: str(d.residence_lga),
    occupation: str(d.profession),
  };
}
