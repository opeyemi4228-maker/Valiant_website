/**
 * Member registration rules, shared by the website's Join form (/api/join)
 * and the Valiant mobile app (/api/mobile/v1/register). Both write to the same
 * `members` table, so a member is a member wherever they signed up, and the
 * same phone number or NIN can never register twice.
 *
 * Two ways to join: "details" members type their name and date of birth; "nin" members
 * give their NIN, confirmed with NIMC (lib/nin-check.js) when Prembly is set
 * up. If their details were found by NIN and phone, the request carries the
 * lookup's `ninTicket` and the name comes from that; otherwise they type it.
 */

import "server-only";
import { db } from "@/lib/db";
import { stateNames } from "@/lib/geography";
import { resolvePlace } from "@/lib/geography-server";
import { findByNin, openTicket } from "@/lib/nin-check";
import { ageOn, ninFingerprint, normaliseNin, normalisePhone, overLimits, text } from "@/lib/submissions";

/**
 * Checks a registration and resolves its place against INEC's register.
 *
 * Returns { ok: true, member, fingerprint } where `member` is what goes in the
 * row's `data` and `fingerprint` is { ninHash, ninLast4 } or null, with the `nin` itself for
 * checking with NIMC (never to be stored) and the `pass` of a lookup already made, if any;
 * { ok: false, status, error, errors } otherwise.
 */
export async function validateRegistration(body, { source = "website" } = {}) {
  const viaNin = body.mode === "nin";
  const phone = normalisePhone(body.phone);
  const nin = viaNin ? normaliseNin(body.nin) : null;
  const fingerprint = nin ? ninFingerprint(nin) : null;
  const pass = fingerprint && body.ninTicket ? openTicket(body.ninTicket, { ninHash: fingerprint.ninHash, phone }) : null;
  const name = pass?.name ?? text(body.name, 120).replace(/\s+/g, " ");
  // "details" members give their date of birth; the age is worked out from it.
  // A bare age is still accepted from app builds that predate the date field.
  const born = viaNin ? null : birthDate(body.dateOfBirth);
  const age = viaNin ? Number.NaN : born ? ageOn(born) : Number.parseInt(text(String(body.age ?? ""), 4), 10);
  const member = {
    registration: viaNin ? "nin" : "details",
    source,
    name,
    firstName: name.split(" ")[0] ?? "",
    phone,
    ...(born && { dateOfBirth: born }),
    age: Number.isFinite(age) ? age : null,
    occupation: text(body.occupation, 80),
    state: stateNames.includes(body.state) ? body.state : "",
    lga: text(body.lga, 80),
    ward: text(body.ward, 120),
    wardCode: text(body.wardCode, 20),
    pollingUnit: text(body.pollingUnit, 200),
    pollingUnitCode: text(body.pollingUnitCode, 24).toUpperCase(),
    referredBy: text(body.referredBy, 24).toUpperCase().replace(/[^A-Z0-9-]/g, ""),
    // Submitting the form is the affirmation; the button says so.
    pledge: true,
  };
  if (!member.referredBy) delete member.referredBy;

  const errors = {};
  if (viaNin) {
    if (!nin) errors.nin = "Your NIN is the 11 digits on your NIN slip or card.";
    else if (body.ninTicket && !pass && fingerprint) errors.nin = "Please look up your NIN again.";
    // Without a lookup, the name is what the NIN record is matched against.
    else if (name.split(" ").length < 2) errors.name = "Enter your first and last name.";
  } else {
    if (name.split(" ").length < 2) errors.name = "Enter your first and last name.";
    const field = body.age !== undefined && body.dateOfBirth === undefined ? "age" : "dateOfBirth";
    if (body.dateOfBirth !== undefined && !born) errors.dateOfBirth = "Choose a real date of birth.";
    else if (member.age === null) errors[field] = field === "age" ? "Enter your age." : "Enter your date of birth.";
    else if (member.age < 18) errors[field] = "Members must be 18 or older.";
    else if (member.age > 120) errors[field] = field === "age" ? "Check your age." : "Check the year you were born.";
  }
  if (!member.phone) errors.phone = "Enter a valid phone number, e.g. 0803 123 4567.";
  if (!member.occupation) errors.occupation = "Enter your occupation.";
  if (!member.state) errors.state = "Select your state.";
  if (!member.lga) errors.lga = "Select your LGA.";
  if (!member.ward) errors.ward = "Select your ward.";
  if (body.unitsAvailable !== false && !member.pollingUnitCode) errors.pollingUnitCode = "Select your polling unit.";

  // Every place must exist in INEC's register; we store the register's own
  // names and codes, never what the client typed.
  if (!errors.state && !errors.lga && !errors.ward && !errors.pollingUnitCode) {
    const resolved = await resolvePlace({ ...member, unitsRequired: body.unitsAvailable !== false });
    if (resolved.ok === null) return { ok: false, status: 503, error: "Location verification is temporarily unavailable. Please try again shortly.", errors: {} };
    if (resolved.ok === false) Object.assign(errors, resolved.errors);
    else if (resolved.ok) Object.assign(member, resolved.place);
  }

  if (Object.keys(errors).length) {
    return { ok: false, status: 422, error: "Please check the highlighted fields.", errors };
  }

  if (nin && !fingerprint) {
    console.error("[join] NIN_HASH_SECRET is not set; refusing to store a NIN.");
    return { ok: false, status: 503, ...NIN_OFF };
  }

  return { ok: true, member, fingerprint, nin, pass };
}

/** "1990-07-14" if that is a real day, not in the future; null otherwise. */
export function birthDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof value === "string" ? value.trim() : "");
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const day = new Date(Date.UTC(y, m - 1, d));
  // 31 February rolls over into March; refuse it rather than guess.
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d) return null;
  if (day > new Date()) return null;
  return match[0];
}

const NIN_OFF = {
  error: 'NIN registration is unavailable just now. Choose "Enter my details" instead.',
  errors: { nin: "Unavailable right now." },
};

/**
 * The first step of the easy way, for the website and the app: NIN and phone
 * in, the member's details and a ticket out. Refuses anyone already registered
 * before a paid lookup is spent. Returns { status, body } to send.
 */
export async function lookupForRegistration(body, { ip, prefix }) {
  const refuse = (status, error, extra) => ({ status, body: { error, ...extra } });
  const nin = normaliseNin(body?.nin);
  const phone = normalisePhone(body?.phone);
  const errors = {
    ...(!nin && { nin: "Your NIN is the 11 digits on your NIN slip or card." }),
    ...(!phone && { phone: "Enter a valid phone number, e.g. 0803 123 4567." }),
  };
  if (Object.keys(errors).length) return refuse(422, "Please check the highlighted fields.", { errors });
  const print = ninFingerprint(nin);
  if (!print) return refuse(503, NIN_OFF.error, { errors: NIN_OFF.errors });
  const [ipOver, phoneOver] = await overLimits([[`${prefix}:ip:${ip}`, 10], [`${prefix}:phone:${phone}`, 5]], 10 * 60 * 1000);
  if (ipOver || phoneOver) return refuse(429, "Too many attempts. Please wait a few minutes and try again.");
  const [taken] = await db()`
    select (select count(*) from members where phone = ${phone})::int as phone,
           (select count(*) from members where nin_hash = ${print.ninHash})::int as nin`;
  if (taken.nin) return { status: 409, body: { ...DUPLICATE_ERRORS.nin, code: "nin_registered" } };
  if (taken.phone) return { status: 409, body: { ...DUPLICATE_ERRORS.phone, code: "phone_registered" } };
  const found = await findByNin({ nin, ninHash: print.ninHash, phone, consent: body.ninConsent });
  if (!found.ok) return refuse(found.status, found.error, { errors: found.errors ?? {}, ...(found.code && { code: found.code }) });
  return { status: 200, body: found.details };
}

/** A friendly reference prefix: VM-<state code>-. Only letters reach it. */
export function referencePrefix(member) {
  const code = member.stateCode;
  const stateCode = (/^[A-Z]{2,3}$/.test(code ?? "") ? code : member.state.replace(/[^A-Za-z]/g, "").slice(0, 3)).toUpperCase();
  return `VM-${stateCode}-`;
}

/** The row's data without fields that only exist during validation. */
export function recordOf(member) {
  const { stateCode, ...record } = member;
  return record;
}

export const DUPLICATE_ERRORS = {
  nin: {
    error: "This NIN is already registered. If you think that's a mistake, contact us.",
    errors: { nin: "Already registered." },
  },
  phone: {
    error: "This phone number is already registered. Sign in to the Valiant App with it.",
    errors: { phone: "Already registered." },
  },
};
