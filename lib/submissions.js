/**
 * Where form submissions go: the Neon Postgres tables made by
 * scripts/db-setup.mjs. If FORMS_WEBHOOK_URL is set, each one is also POSTed
 * there (a Google Apps Script, Zapier or Make hook) as a second copy.
 */

import "server-only";
import { createHmac } from "node:crypto";
import { after } from "next/server";
import { db, violatedConstraint } from "@/lib/db";

/** Members' personal data goes to this hook, so it must be HTTPS (plain http only for local testing). */
const WEBHOOK = (() => {
  const raw = process.env.FORMS_WEBHOOK_URL;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:")) return url.href;
  } catch {}
  console.error("[forms] FORMS_WEBHOOK_URL must be an https:// address; no copies will be sent.");
  return null;
})();
const TABLES = new Set(["members", "choirs", "messages"]);

function table(kind) {
  if (!TABLES.has(kind)) throw new Error(`Unknown submission kind: ${kind}`);
  return kind;
}

/**
 * Does this record's NIN match approve the membership? Only a live match does,
 * and not for a NIN whose membership was rejected and then deleted: otherwise
 * deleting and joining again would undo a coordinator's decision.
 */
export async function ninApproves(data, ninHash) {
  if (!ninHash || data?.ninCheck?.status !== "matched" || data.ninCheck.sandbox) return false;
  const [barred] = await db()`select 1 from audit_log where action = 'member.self_deleted' and detail->>'rejectedNin' = ${ninHash} limit 1`;
  return !barred;
}

/** For the activity log: approved by their NIN, not by a person. */
export const logNinApproval = (reference) =>
  db()`insert into audit_log (admin_id, action, target, detail) values (null, 'member.verified', ${reference}, ${JSON.stringify({ via: "nin" })}::jsonb)`;

/**
 * Stores a record. The database numbers it, so two people submitting at the
 * same moment can never get the same reference: it's `prefix` plus the row
 * number padded to `pad` digits (no prefix, no reference).
 *
 * A member whose NIN matched is saved as verified; everyone else as pending.
 *
 * Returns { reference, status } on success, { duplicate: "phone" | "nin" } when a
 * member is already registered, or null if it couldn't be stored.
 */
export async function save(kind, record, { prefix = null, pad = 6 } = {}) {
  const { ninHash = null, ...data } = record;
  let row;
  try {
    const status = kind === "members" && (await ninApproves(data, ninHash)) ? "verified" : "pending";
    const rows =
      kind === "members"
        ? await db()`
            with n as (select nextval(pg_get_serial_sequence('members', 'id')) as id)
            insert into members (id, reference, phone, nin_hash, data, status, reviewed_at)
            select n.id, ${prefix}::text || lpad(n.id::text, ${pad}::int, '0'), ${data.phone}, ${ninHash}, ${JSON.stringify(data)}::jsonb,
                   ${status}::text, case when ${status}::text = 'verified' then now() end
            from n
            returning id, reference, received_at, status`
        : await db().query(
            `with n as (select nextval(pg_get_serial_sequence('${table(kind)}', 'id')) as id)
             insert into ${table(kind)} (id, reference, data)
             select n.id, $1::text || lpad(n.id::text, $2::int, '0'), $3::jsonb from n
             returning reference, received_at`,
            [prefix, pad, JSON.stringify(data)]
          );
    row = rows[0];
  } catch (error) {
    const constraint = violatedConstraint(error);
    if (constraint === "members_phone_key") return { duplicate: "phone" };
    if (constraint === "members_nin_hash_key") return { duplicate: "nin" };
    console.error(`[forms] could not store ${kind}:`, error.message);
    return null;
  }

  if (row.status === "verified") await logNinApproval(row.reference).catch((error) => console.error("[forms] approval not logged:", error.message));

  // Tell whoever invited this member, after the response, so sign-up never waits on it.
  if (kind === "members" && data.referredBy) {
    after(() => import("@/lib/rewards").then((r) => r.notifyReferral(data.referredBy, data.name, row.id)).catch(() => {}));
  }

  if (WEBHOOK) {
    const entry = { kind, receivedAt: new Date(row.received_at).toISOString(), reference: row.reference, ...data };
    // Sent after the response, so a slow hook never keeps anyone waiting.
    after(async () => {
      try {
        const res = await fetch(WEBHOOK, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(entry),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) console.error(`[forms] webhook answered ${res.status} for ${kind}`);
      } catch (error) {
        console.error(`[forms] webhook failed for ${kind}:`, error.message);
      }
    });
  }

  return { reference: row.reference, status: row.status };
}

/**
 * The caller's address, for throttling. On Vercel both headers are set by the
 * edge and can't be forged by the client; x-real-ip is preferred because it is
 * a single value. Capped in length so a hostile header can't bloat rate_hits.
 */
export function clientIp(headers) {
  const ip = headers.get("x-real-ip") || headers.get("x-forwarded-for")?.split(",")[0];
  return ip?.trim().slice(0, 64) || "local";
}

/**
 * Reads a form's JSON body safely. Insists on an application/json content
 * type, which a cross-site HTML form can't send without a CORS preflight, so
 * another site can't silently post registrations from a visitor's browser.
 * Refuses bodies over `maxBytes` and anything that isn't a plain object.
 * Returns the object, or null.
 */
export async function readJson(request, maxBytes = 32 * 1024) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return null;
  const declared = Number(request.headers.get("content-length"));
  if (declared > maxBytes) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  try {
    const body = JSON.parse(raw);
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

/**
 * Counts this hit against `key` and says whether the caller is over `limit`
 * in the last `windowMs`. Kept in Postgres, not memory, because on Vercel
 * every request may land on a different instance. If the database can't be
 * reached we refuse the operation rather than bypass authentication throttles.
 */
export async function overLimit(key, { limit, windowMs }) {
  return (await overLimits([[key, limit]], windowMs))[0];
}

/** Several counters in one round trip: [[key, limit], ...] → [over?, ...]. */
export async function overLimits(checks, windowMs) {
  try {
    const keys = checks.map(([k]) => k);
    const rows = await db()`
      with hit as (insert into rate_hits (key) select unnest(${keys}::text[]) returning key)
      select k.key, (select count(*)::int from rate_hits r where r.key = k.key and r.at > now() - make_interval(secs => ${windowMs / 1000})) + 1 as n
      from unnest(${keys}::text[]) as k(key)`;
    // Now and then, sweep away hits older than a day, after the response.
    if (Math.random() < 0.02) after(() => db()`delete from rate_hits where at < now() - interval '1 day'`.catch(() => {}));
    return checks.map(([key, limit]) => (rows.find((r) => r.key === key)?.n ?? 0) > limit);
  } catch (error) {
    console.error("[rate] limiter unavailable:", error.message);
    return checks.map(() => true);
  }
}

/** Five form posts per address per ten minutes. */
export function rateLimited(request, { limit = 5, windowMs = 10 * 60 * 1000 } = {}) {
  const path = new URL(request.url).pathname;
  return overLimit(`form:${path}:${clientIp(request.headers)}`, { limit, windowMs });
}

/* ── Field helpers shared by the routes ─────────────────────────────────── */

export const text = (value, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/**
 * A practical email check. Deliberately strict: no spaces, quotes, `?`, `&`,
 * `<` or `>`, so an address can be dropped into a mailto: link or a CSV
 * without smuggling in extra headers (cc, bcc, body) or markup.
 */
export const isEmail = (value) =>
  typeof value === "string" &&
  value.length <= 254 &&
  /^[A-Za-z0-9.!#$%'*+/=^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/.test(value);

/**
 * Nigerian numbers in any common spelling become +234XXXXXXXXXX. Anything
 * already international (a diaspora member) is kept as typed, digits only.
 */
export function normalisePhone(value) {
  const raw = text(value, 30).replace(/[\s\-().]/g, "");
  if (/^0[789][01]\d{8}$/.test(raw)) return "+234" + raw.slice(1);
  if (/^234[789][01]\d{8}$/.test(raw)) return "+" + raw;
  if (/^\+234[789][01]\d{8}$/.test(raw)) return raw;
  if (/^\+\d{8,15}$/.test(raw)) return raw;
  return null;
}

/** A NIN is exactly eleven digits, and never one digit repeated. */
export function normaliseNin(value) {
  const digits = text(value, 20).replace(/\D/g, "");
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return null;
  return digits;
}

/**
 * A NIN is never stored as typed. We keep a keyed fingerprint, enough to spot
 * the same NIN registering twice but useless to anyone who reads the file, and
 * the last four digits so staff can confirm a member on the phone.
 *
 * Production needs NIN_HASH_SECRET; without it we refuse rather than fall back
 * to an unkeyed hash, which eleven digits make easy to reverse.
 */
export function ninFingerprint(nin) {
  let secret = process.env.NIN_HASH_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") return null;
    secret = "development-only-nin-secret";
  }
  return {
    ninHash: createHmac("sha256", secret).update(nin).digest("hex"),
    ninLast4: nin.slice(-4),
  };
}

export function ageOn(dateString, today = new Date()) {
  const dob = new Date(dateString);
  if (Number.isNaN(dob.getTime())) return null;
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--;
  return age;
}

export function json(body, status = 200) {
  return Response.json(body, { status });
}
