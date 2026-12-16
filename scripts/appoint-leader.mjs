/**
 * Appoints a member to a leadership seat from the command line: how the first
 * Super Admin or National Coordinator is made, before anyone can do it in the app.
 *
 *   npm run leader:appoint -- <phone | email | VM-reference> <level> [state] [lga] [wardCode] [--verify]
 *   npm run leader:appoint -- 08012345678 national
 *   npm run leader:appoint -- VM-EKI-000123 state Ekiti
 *   npm run leader:appoint -- --list
 *   npm run leader:appoint -- --end <phone | email | VM-reference>
 *
 * Levels: super, national, state, lga, ward. --verify also verifies a member
 * still pending (only appointed members must be verified).
 */

import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Put it in .env.local.");
  process.exit(1);
}
const sql = neon(url);
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const [who, level, state = null, lga = null, wardCode = null] = args.filter((a) => !a.startsWith("--"));
const TITLES = { super: "Super Admin", national: "National Coordinator", state: "State Coordinator", lga: "LGA Coordinator", ward: "Ward Coordinator", pu: "Polling Unit Coordinator" };

if (flags.has("--list")) {
  const rows = await sql`select l.id, l.level, l.place_key, l.appointed_at, m.reference, m.data->>'name' as name
    from leaders l join members m on m.id = l.member_id where l.ended_at is null order by l.level, l.place_key`;
  for (const r of rows) console.log(`${TITLES[r.level].padEnd(18)} ${r.place_key.padEnd(30)} ${r.name} (${r.reference})`);
  if (!rows.length) console.log("No leaders appointed yet.");
  process.exit(0);
}

function phoneOf(value) {
  const digits = String(value).replace(/\D/g, "");
  if (/^0\d{10}$/.test(digits)) return `+234${digits.slice(1)}`;
  if (/^234\d{10}$/.test(digits)) return `+${digits}`;
  return null;
}

if (!who) {
  console.error("Say who: a phone number, email or VM- reference.");
  process.exit(1);
}
const phone = phoneOf(who);
const [member] = await sql`select * from members
  where (${phone}::text is not null and phone = ${phone})
     or lower(coalesce(email, '')) = ${String(who).toLowerCase()}
     or upper(coalesce(reference, '')) = ${String(who).toUpperCase()}
  limit 1`;
if (!member) {
  console.error(`No member matches ${who}. They must register in the app or on the website first.`);
  process.exit(1);
}
const name = member.data?.name || member.reference;

if (flags.has("--end")) {
  const ended = await sql`update leaders set ended_at = now(), end_reason = 'Ended from the command line'
    where member_id = ${member.id} and ended_at is null returning level`;
  console.log(ended.length ? `${name} is no longer ${TITLES[ended[0].level]}.` : `${name} holds no seat.`);
  process.exit(0);
}

if (!TITLES[level] || level === "pu") {
  console.error("Level must be one of: super, national, state, lga, ward. (Polling unit seats, Secretaries and Finance Directors are appointed in the app.)");
  process.exit(1);
}
const d = member.data ?? {};
const seat =
  level === "super" || level === "national" ? { state: null, lga: null, ward: null, ward_code: null, key: "NG" }
  : level === "state" ? { state, lga: null, ward: null, ward_code: null, key: state }
  : level === "lga" ? { state, lga, ward: null, ward_code: null, key: `${state}|${lga}` }
  : { state, lga, ward: d.wardCode === wardCode ? d.ward : null, ward_code: wardCode, key: wardCode };
if (level !== "super" && level !== "national") {
  if (!state || (level !== "state" && !lga) || (level === "ward" && !wardCode)) {
    console.error("Give the seat's state (and LGA, and ward code for a ward).");
    process.exit(1);
  }
  const lives = d.state === seat.state && (!seat.lga || d.lga === seat.lga) && (!seat.ward_code || d.wardCode === seat.ward_code);
  if (!lives) {
    console.error(`${name} lives in ${[d.ward, d.lga, d.state].filter(Boolean).join(", ")}, not in that seat's area.`);
    process.exit(1);
  }
}
if (member.status !== "verified") {
  if (!flags.has("--verify")) {
    console.error(`${name} is ${member.status}. Add --verify to verify them as you appoint them.`);
    process.exit(1);
  }
  await sql`update members set status = 'verified', status_note = null, reviewed_at = now() where id = ${member.id}`;
}
try {
  await sql`insert into leaders (member_id, level, state, lga, ward, ward_code, place_key)
    values (${member.id}, ${level}, ${seat.state}, ${seat.lga}, ${seat.ward}, ${seat.ward_code}, ${seat.key})`;
  await sql`insert into leader_log (actor_id, action, target_id, detail) values (null, 'leader.appoint', ${member.id}, ${JSON.stringify({ level, place: seat.key, via: "cli" })}::jsonb)`;
  await sql`insert into notifications (member_id, type, body, target)
    values (${member.id}, 'system', ${`You've been appointed ${TITLES[level]}. Open the Leader console from your Me tab.`}, 'lead')`;
} catch (error) {
  if (error.code === "23505") {
    console.error(`${name} already holds a seat, or that seat is taken. See: npm run leader:appoint -- --list`);
    process.exit(1);
  }
  throw error;
}
console.log(`${name} (${member.reference}) is now ${TITLES[level]}${seat.key === "NG" ? "" : ` for ${seat.key}`}.`);
