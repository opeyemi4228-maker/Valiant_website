/**
 * Confirming a member's NIN with NIMC through Prembly (lib/prembly.js).
 *
 * Two ways to match. The easy one: the member gives their NIN and the phone
 * number linked to it, and findByNin() brings back their details with a signed
 * ticket to register with. Nothing on the record is shown unless the phone
 * matches. Otherwise (a new line, say) they type the name on their NIN slip.
 *
 * The NIN is never stored, so it can only be checked while the member is
 * giving it: when they register, or on POST /me/nin. What is kept is the
 * outcome, in the row's `data.ninCheck`:
 *
 *   { status: "matched" | "unavailable", by?: "phone" | "name", at, sandbox? }
 *
 * A match approves the membership (ninApproves in lib/submissions.js). Sandbox
 * matches approve nobody. With no match a coordinator still decides.
 */

import "server-only";
import { timingSafeEqual } from "node:crypto";
import { stateNames } from "@/lib/geography";
import { stateTree } from "@/lib/geography-server";
import { sign } from "@/lib/member-auth";
import { ageOn, overLimit, overLimits } from "@/lib/submissions";
import { lookupNin, premblyReady, premblySandbox } from "@/lib/prembly";

const DAY = 24 * 60 * 60 * 1000;

/** True only for a real match: a sandbox match never counts on the live site. */
export function ninVerified(row) {
  const check = row?.data?.ninCheck;
  return Boolean(row?.nin_hash) && check?.status === "matched" && !(check.sandbox && process.env.VERCEL_ENV === "production");
}

const words = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’`.]/g, "")
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length > 1);

/**
 * Does the typed name belong to the record? In any order, it must hold the
 * whole surname and at least one of the given names (first or middle).
 */
export function nameMatches(typed, record) {
  const said = words(typed);
  // "Ade Bayo" and "Ade-Bayo" are also "Adebayo".
  const given = new Set([...said, ...said.slice(1).map((w, i) => said[i] + w)]);
  const surname = words(record.surname);
  if (!surname.length || !(surname.every((w) => given.has(w)) || given.has(surname.join("")))) return false;
  const own = [words(record.firstname), words(record.middlename)].flatMap((n) => [...n, n.join("")]).filter(Boolean);
  // The second case is someone whose first name is also their surname.
  return own.some((w) => given.has(w) && !surname.includes(w)) || (own.length > 0 && said.length > 1 && own.every((w) => surname.includes(w)));
}

const stop = (status, error, errors) => ({ ok: false, status, error, errors });

/**
 * Consent, limits and the paid lookup. Each check costs money, so one NIN gets
 * five a day, and the whole site gets PREMBLY_DAILY_LIMIT (1000).
 * Returns { found } or { refused }; found is "unavailable" when over the site's limit.
 */
async function lookup({ nin, ninHash, consent }) {
  if (consent !== true) return { refused: stop(422, "Agree to your NIN being checked with NIMC first.", { nin: "Please agree to the NIN check." }) };
  if (await overLimit(`nin:${ninHash}`, { limit: 5, windowMs: DAY })) {
    return { refused: stop(429, "This NIN has been tried too many times today. Please try again tomorrow.", { nin: "Too many attempts today." }) };
  }
  const daily = Number(process.env.PREMBLY_DAILY_LIMIT);
  const [spent] = await overLimits([["nin:day", Number.isSafeInteger(daily) && daily > 0 ? daily : 1000]], DAY);
  if (spent) {
    console.error("[nin] daily limit reached; members are joining unconfirmed");
    return { found: { status: "unavailable" } };
  }
  const found = await lookupNin(nin);
  if (found.status === "not_found") return { refused: stop(422, "NIMC has no record of that NIN. Check the number and try again.", { nin: "Not found. Check all 11 digits." }) };
  return { found };
}

const tooYoung = () => stop(422, "Members must be 18 or older.", { nin: "Members must be 18 or older." });
const matched = (by, age, at = new Date().toISOString(), sandbox = premblySandbox()) => ({ age, ninCheck: { status: "matched", by, at, ...(sandbox && { sandbox: true }) } });

/**
 * Checks `nin` against `name`, or accepts the `pass` of a lookup already done
 * (openTicket). Returns { ok: true, fields } to merge into the member's data
 * (with their age when confirmed), or { ok: false, status, error, errors }. If
 * Prembly can't answer, nobody is turned away: the member goes on unconfirmed
 * and can confirm later in the app. The answers never repeat what NIMC holds.
 */
export async function checkNin({ nin, ninHash, name, consent, pass = null }) {
  if (!premblyReady()) return { ok: true, fields: {} };
  if (pass) return { ok: true, fields: matched("phone", pass.age, pass.at, pass.sandbox) };
  const { found, refused } = await lookup({ nin, ninHash, consent });
  if (refused) return refused;
  if (found.status === "unavailable") return { ok: true, fields: { ninCheck: { status: "unavailable", at: new Date().toISOString() } } };
  if (!nameMatches(name, found)) {
    return stop(422, "That name doesn't match this NIN. Use the name on your NIN slip.", { name: "Use the name on your NIN slip." });
  }
  const age = ageOn(found.birthdate);
  if (age === null || age < 18) return tooYoung();
  return { ok: true, fields: matched("name", age) };
}

/* ── Finding a member by NIN and phone ───────────────────────────────────── */

const TICKET_MINUTES = 30;

/** "AMANDA-OBI" as "Amanda-Obi", "O'NEIL" as "O'Neil". */
export const properName = (s) =>
  s.replace(/\s+/g, " ").trim().toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase());

// The signature also covers the NIN's fingerprint, which the ticket doesn't carry:
// it only opens for someone who sends that same NIN and phone again.
const ticketSignature = (payload, ninHash) => sign("nin-ticket", `${payload}:${ninHash}`);

function makeTicket(facts, ninHash) {
  const payload = Buffer.from(JSON.stringify(facts)).toString("base64url");
  return `${payload}.${ticketSignature(payload, ninHash)}`;
}

/** The { name, age, at, sandbox } behind a ticket for this NIN and phone, or null. */
export function openTicket(ticket, { ninHash, phone }) {
  const m = /^([A-Za-z0-9_-]{20,1000})\.([0-9a-f]{64})$/.exec(typeof ticket === "string" ? ticket : "");
  if (!m || !timingSafeEqual(Buffer.from(m[2], "hex"), Buffer.from(ticketSignature(m[1], ninHash), "hex"))) return null;
  const t = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
  // A sandbox ticket is no use once a live key is in place.
  if (t.phone !== phone || !(t.expires > Date.now()) || t.sandbox !== premblySandbox()) return null;
  return { name: t.name, age: t.age, at: t.at, sandbox: t.sandbox };
}

const letters = (s) => String(s ?? "").normalize("NFD").replace(/[^A-Za-z]/g, "").toLowerCase();

/** NIMC's state and LGA of residence as INEC spells them, to start the voting place with. "" when unsure. */
async function homeOf(found) {
  const said = letters(found.state).replace(/state$/, "");
  const state = /^(fct|abuja|fctabuja|abujafct)$/.test(said) ? "Federal Capital Territory" : stateNames.find((n) => letters(n) === said) ?? "";
  const tree = state && found.lga ? await stateTree(state) : null;
  const lga = tree?.lgas.find((l) => letters(l.name) === letters(found.lga));
  return { state, lga: lga?.name ?? "", lgaCode: lga?.code ?? "" };
}

/**
 * The easy way to register. Returns { ok: true, details } with a ticket, or
 * { ok: false, status, error, errors, code }. Code "type_name" means: carry on
 * by typing the name on the NIN slip instead.
 */
export async function findByNin({ nin, ninHash, phone, consent }) {
  const byHand = (status, error, errors) => ({ ...stop(status, error, errors), code: "type_name" });
  if (!premblyReady()) return byHand(503, "We can't look up NINs just now. Type your name instead.");
  const { found, refused } = await lookup({ nin, ninHash, consent });
  if (refused) return refused;
  if (found.status === "unavailable") return byHand(503, "We can't look up NINs just now. Type your name instead.");
  // Sandbox people are made up, so any phone will do for trying the form.
  if (!premblySandbox() && found.phone !== phone) {
    return byHand(422, "That isn't the phone number linked to this NIN. Use the linked number, or type your name instead.", { phone: "Not the number linked to this NIN." });
  }
  const age = ageOn(found.birthdate);
  if (age === null || age < 18) return tooYoung();
  const name = properName([found.firstname, found.middlename, found.surname].filter(Boolean).join(" ")).slice(0, 120);
  const at = new Date().toISOString();
  const ticket = makeTicket({ name, age, phone, at, sandbox: premblySandbox(), expires: Date.now() + TICKET_MINUTES * 60_000 }, ninHash);
  return { ok: true, details: { ticket, name, firstName: name.split(" ")[0], age, occupation: properName(found.occupation), ...(await homeOf(found)) } };
}
