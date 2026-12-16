/**
 * Member sign-in for the Valiant mobile app.
 *
 * A member proves they own their phone number with a six-digit code sent by
 * SMS. Only an HMAC of the code is stored, it expires in ten minutes, and five
 * wrong guesses burn it. Once a member has set a password they may use that
 * instead.
 *
 * A successful sign-in creates a row in `member_sessions`. The app keeps the
 * random token in the device's secure storage (Keychain / Keystore) and sends
 * it as `Authorization: Bearer <token>`; the database keeps only its SHA-256,
 * so a leaked table can't be replayed. Sessions slide: each use within their
 * lifetime pushes the expiry out again.
 */

import "server-only";
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import { db } from "@/lib/db";
import { clientIp, overLimit } from "@/lib/submissions";

const SESSION_DAYS = 180;
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const MAX_RESENDS = 3;
/**
 * Wrong codes a phone number may send in an hour, across every challenge.
 * Each challenge burns after MAX_ATTEMPTS, but starting new ones is cheap, so
 * this is the cap that actually bounds guessing against one number.
 */
const MAX_FAILS_PER_PHONE_HOUR = 10;
export const RESEND_AFTER_SECONDS = 45;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

/**
 * Whether phones are confirmed with a texted code. Off until an SMS provider
 * is set up (set PHONE_CODES=on with KUDISMS_API_KEY and KUDISMS_SENDER_ID). Meanwhile a member
 * registers with a password, is saved at once, and signs in with that
 * password. The app reads this from GET /config.
 */
export const phoneCodesOn = () => process.env.PHONE_CODES === "on";

function secret() {
  const value = process.env.MEMBER_AUTH_SECRET || process.env.NIN_HASH_SECRET;
  if (value) return value;
  if (process.env.NODE_ENV === "production") throw new Error("MEMBER_AUTH_SECRET is not set.");
  return "development-only-member-secret";
}

/** A signature only this server can make. `purpose` keeps one use from standing in for another. */
export const sign = (purpose, value) => createHmac("sha256", secret()).update(`${purpose}:${value}`).digest("hex");

const codeHash = (challengeId, code) => createHmac("sha256", secret()).update(`${challengeId}:${code}`).digest("hex");

function sameHash(a, b) {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * App Store and Play Store reviewers can't receive an SMS on a Nigerian line,
 * so a single review number may sign in with a fixed code. Both must be set,
 * and the number must belong to a real member row made for the purpose.
 */
function reviewCode(phone) {
  const reviewPhone = process.env.REVIEW_PHONE;
  const code = process.env.REVIEW_CODE;
  return reviewPhone && code && /^\d{6}$/.test(code) && phone === reviewPhone ? code : null;
}

/* ── SMS ─────────────────────────────────────────────────────────────────── */

/**
 * Sends the code with KudiSMS (https://kudisms.net/docs). We make the code,
 * keep only its hash and count the guesses; KudiSMS only delivers it. Two
 * routes, both for an approved Corporate Sender ID, which reaches DND lines:
 *
 *  - /otp, when KUDISMS_APP_NAME_CODE and KUDISMS_TEMPLATE_CODE are set: the
 *    approved OTP template carries the code. The most reliable for codes.
 *  - /corporate otherwise: our own wording, as a transactional message.
 *
 * Only Nigerian numbers can be texted. Without a key in development, the code
 * is printed to the server console instead.
 */
const KUDISMS_ERRORS = { "100": "token is invalid", "101": "account deactivated", "105": "sender ID blocked", "106": "sender ID does not exist", "107": "phone number refused", "109": "not enough credit", "111": "sender ID not approved for this route", "188": "sender ID not approved", "300": "missing parameters" };

async function deliver(phone, code) {
  const token = process.env.KUDISMS_API_KEY?.trim();
  const message = `${code} is your Valiant code. It expires in ${CODE_MINUTES} minutes. Never share it with anyone, including Movement staff.`;

  if (!token) {
    if (process.env.NODE_ENV === "production") {
      console.error("[otp] KUDISMS_API_KEY is not set; cannot send codes.");
      return false;
    }
    console.log(`\n[otp] DEV ONLY: code for ${phone} is ${code}\n`);
    return true;
  }
  if (!/^\+234[789][01]\d{8}$/.test(phone)) {
    console.error("[otp] only Nigerian numbers can receive codes");
    return false;
  }

  const app = process.env.KUDISMS_APP_NAME_CODE?.trim();
  const template = process.env.KUDISMS_TEMPLATE_CODE?.trim();
  const route = app && template ? "otp" : "corporate";
  const fields = {
    token,
    senderID: process.env.KUDISMS_SENDER_ID?.trim() || "Valiant",
    recipients: phone.slice(1),
    ...(route === "otp" ? { otp: code, appnamecode: app, templatecode: template } : { message }),
  };
  try {
    const res = await fetch(`https://my.kudisms.net/api/${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(fields),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.status === "success" && String(body.error_code) === "000") return true;
    // The reply never holds the code, but it is cut short and kept to known shapes anyway.
    const codeSeen = /^\d{3}$/.test(String(body?.error_code ?? "")) ? String(body.error_code) : "none";
    console.error(`[otp] KudiSMS refused (${route}): HTTP ${res.status}, error ${codeSeen}${KUDISMS_ERRORS[codeSeen] ? `, ${KUDISMS_ERRORS[codeSeen]}` : ""}`);
    return false;
  } catch (error) {
    console.error("[otp] could not reach KudiSMS:", error?.name ?? "error");
    return false;
  }
}

/* ── Challenges ──────────────────────────────────────────────────────────── */

/**
 * Starts a challenge and sends its code. `payload` (registrations only) is the
 * validated member record, held until the code proves the phone is theirs.
 * Returns { id, expiresAt } or null if the SMS could not be sent.
 */
export async function startChallenge({ purpose, phone, payload = null, memberId = null }) {
  const [row] = await db()`
    insert into otp_challenges (purpose, phone, code_hash, payload, member_id, expires_at)
    values (${purpose}, ${phone}, 'pending', ${payload ? JSON.stringify(payload) : null}::jsonb, ${memberId},
            now() + make_interval(mins => ${CODE_MINUTES}))
    returning id, expires_at`;
  const code = reviewCode(phone) ?? String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db()`update otp_challenges set code_hash = ${codeHash(row.id, code)} where id = ${row.id}`;
  if (!reviewCode(phone) && !(await deliver(phone, code))) {
    await db()`delete from otp_challenges where id = ${row.id}`;
    return null;
  }
  return { id: row.id, expiresAt: row.expires_at };
}

/** A fresh code for the same challenge. Returns { ok, retryIn? , error? }. */
export async function resendChallenge(id) {
  if (!isUuid(id)) return { ok: false, error: "That code has expired. Start again." };
  const [row] = await db()`
    select id, phone, resends, extract(epoch from (now() - sent_at))::int as age
    from otp_challenges where id = ${id} and consumed_at is null and created_at > now() - interval '1 hour'`;
  if (!row) return { ok: false, error: "That code has expired. Start again." };
  if (row.age < RESEND_AFTER_SECONDS) return { ok: false, retryIn: RESEND_AFTER_SECONDS - row.age, error: "Please wait a moment before asking again." };
  if (row.resends >= MAX_RESENDS) return { ok: false, error: "Too many codes requested. Start again in a few minutes." };

  const code = reviewCode(row.phone) ?? String(randomInt(0, 1_000_000)).padStart(6, "0");
  const [updated] = await db()`
    update otp_challenges
    set code_hash = ${codeHash(row.id, code)}, resends = resends + 1, sent_at = now(),
        expires_at = now() + make_interval(mins => ${CODE_MINUTES})
    where id = ${row.id} and consumed_at is null and resends < ${MAX_RESENDS}
      and sent_at <= now() - make_interval(secs => ${RESEND_AFTER_SECONDS})
    returning id`;
  if (!updated) return { ok: false, error: "A code was just requested or this challenge has ended. Please wait and try again." };
  if (!reviewCode(row.phone) && !(await deliver(row.phone, code))) {
    return { ok: false, error: "We couldn't send a code just now. Please try again shortly." };
  }
  return { ok: true };
}

/**
 * Checks a code. On success the challenge is consumed (exactly once, even if
 * two requests race) and returned; otherwise { error }.
 */
export async function consumeChallenge(id, code) {
  if (!isUuid(id) || !/^\d{6}$/.test(String(code ?? ""))) return { error: "Enter the six-digit code." };

  const [row] = await db()`
    update otp_challenges set attempts = attempts + 1
    where id = ${id} and consumed_at is null
    returning id, purpose, phone, code_hash, payload, member_id, attempts, expires_at < now() as expired`;
  if (!row) return { error: "That code has expired. Ask for a new one." };
  if (row.expired) return { error: "That code has expired. Ask for a new one." };
  if (row.attempts > MAX_ATTEMPTS) return { error: "Too many wrong codes. Ask for a new one." };
  if (await phoneLocked(row.phone)) return { error: "Too many wrong codes for this number. Please try again in an hour." };
  if (!sameHash(row.code_hash, codeHash(row.id, String(code)))) {
    // Counted against the number itself, so fresh challenges don't buy fresh guesses.
    await overLimit(`otp:fail:${row.phone}`, { limit: MAX_FAILS_PER_PHONE_HOUR, windowMs: 60 * 60 * 1000 });
    const left = MAX_ATTEMPTS - row.attempts;
    return { error: left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong codes. Ask for a new one." };
  }

  const [won] = await db()`update otp_challenges set consumed_at = now() where id = ${id} and consumed_at is null and code_hash = ${row.code_hash} and attempts <= ${MAX_ATTEMPTS} and expires_at > now() returning id`;
  if (!won) return { error: "That code has already been used." };
  return { challenge: row };
}

/** Whether this number has sent too many wrong codes in the last hour. Reads only; never counts a hit. */
async function phoneLocked(phone) {
  const [row] = await db()`select count(*)::int as n from rate_hits where key = ${`otp:fail:${phone}`} and at > now() - interval '1 hour'`;
  return row.n >= MAX_FAILS_PER_PHONE_HOUR;
}

const isUuid = (value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);

/* ── Sessions ────────────────────────────────────────────────────────────── */

const clean = (value, max) => value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max) || null;

export async function createSession(memberId, request) {
  const token = randomBytes(32).toString("base64url");
  const platform = clean(request.headers.get("x-valiant-platform") || "", 16);
  const device = clean(request.headers.get("x-valiant-device") || "", 80);
  const [{ others }] = await db()`select count(*)::int as others from member_sessions where member_id = ${memberId} and expires_at > now()`;
  await db()`
    insert into member_sessions (token_hash, member_id, expires_at, platform, device, ip)
    values (${sha256(token)}, ${memberId}, now() + make_interval(days => ${SESSION_DAYS}), ${platform}, ${device}, ${clientIp(request.headers)})`;
  await db()`update members set phone_verified_at = coalesce(phone_verified_at, now()), last_seen_at = now() where id = ${memberId}`;
  // Signed in somewhere new while other devices are signed in: tell the member,
  // so a stolen password is noticed. After the response, and never fatal.
  if (others > 0) {
    after(() =>
      import("@/lib/feed")
        .then(({ notify }) =>
          notify(memberId, {
            type: "system",
            body: `New sign-in on ${device || "another device"}. If this wasn't you, change your password in Settings: that signs out every other device.`,
            target: "me",
          })
        )
        .catch(() => {})
    );
  }
  return token;
}

/**
 * A member who signs in with a texted code has just proved they hold the
 * phone, so for the next 15 minutes that session may set a new password
 * without the old one: "forgot my password" is sign in with a code, then
 * choose a new one. Kept in rate_hits, which is swept after a day.
 */
const RESET_MINUTES = 15;
const resetKey = (tokenHash) => `code-signin:${tokenHash}`;

export async function markCodeSignIn(token) {
  await db()`insert into rate_hits (key) values (${resetKey(sha256(token))})`;
}

export async function signedInByCodeRecently(tokenHash) {
  const [row] = await db()`select 1 from rate_hits where key = ${resetKey(tokenHash)} and at > now() - make_interval(mins => ${RESET_MINUTES}) limit 1`;
  return Boolean(row);
}

function bearer(request) {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(header);
  return match ? match[1] : null;
}

/** The signed-in member's row, or null. */
export async function authenticate(request) {
  const token = bearer(request);
  if (!token) return null;
  const hash = sha256(token);
  const [row] = await db()`
    select m.*, s.token_hash, s.last_seen_at as session_seen_at
    from member_sessions s join members m on m.id = s.member_id
    where s.token_hash = ${hash} and s.expires_at > now()`;
  if (!row) return null;

  // Touch the session at most once an hour, after the response.
  if (Date.now() - new Date(row.session_seen_at).getTime() > 60 * 60 * 1000) {
    after(async () => {
      try {
        await db()`update member_sessions set last_seen_at = now(), expires_at = now() + make_interval(days => ${SESSION_DAYS}) where token_hash = ${hash}`;
        await db()`update members set last_seen_at = now() where id = ${row.id}`;
      } catch {}
    });
  }
  return row;
}

export async function endSession(request, device = null) {
  const token = bearer(request);
  if (!token) return;
  const [gone] = await db()`delete from member_sessions where token_hash = ${sha256(token)} returning member_id`;
  // This phone stops getting the member's messages and calls, even while they
  // stay signed in on another. Signed out everywhere: no phone gets them.
  if (gone) {
    if (device) await db()`delete from member_devices where member_id = ${gone.member_id} and device = ${device}`;
    await db()`delete from member_devices where member_id = ${gone.member_id}
      and not exists (select 1 from member_sessions s where s.member_id = ${gone.member_id} and s.expires_at > now())`;
  }
}
