import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { db, pg } from "./database.mjs";
import { hashPassword } from "../lib/admin/password.mjs";
import { readImage } from "../lib/feed.js";
import { consumeChallenge, resendChallenge } from "../lib/member-auth.js";
import { POST as changePassword } from "../app/api/mobile/v1/me/password/route.js";
import { DELETE as deleteMe } from "../app/api/mobile/v1/me/route.js";
import { POST as withdraw } from "../app/api/mobile/v1/wallet/withdraw/route.js";
import { POST as review } from "../app/api/mobile/v1/lead/members/[id]/route.js";
import { GET as profileImage } from "../app/api/mobile/v1/members/images/[id]/route.js";

const sql = db();
// The test database runs each query as it is built; a transaction is just all of them.
sql.transaction ??= (queries) => Promise.all(queries);
process.env.MONNIFY_API_KEY = "test";
process.env.MONNIFY_SECRET_KEY = "test";
process.env.MONNIFY_CONTRACT_CODE = "test";
process.env.MONNIFY_DISBURSEMENT_ACCOUNT = "test";
process.env.MONNIFY_PAYOUTS_ENABLED = "true";

const sha = (t) => createHash("sha256").update(t).digest("hex");
const place = { state: "Lagos", lga: "Ikeja", ward: "Ward A", wardCode: "LAG-001-01" };
let n = 0;
async function makeMember({ password = null, status = "verified" } = {}) {
  n += 1;
  const [m] = await sql`insert into members (reference, phone, status, password_hash, data)
    values (${`VM-H-${n}`}, ${`+23480100000${String(n).padStart(2, "0")}`}, ${status}, ${password ? await hashPassword(password) : null},
      ${JSON.stringify({ name: `Hard Member${n}`, ...place })}::jsonb) returning *`;
  const token = `tok${n}`.padEnd(40, "x");
  await sql`insert into member_sessions (token_hash, member_id, expires_at) values (${sha(token)}, ${m.id}, now() + interval '1 day')`;
  return { ...m, token };
}
const req = (token, body, { method = "POST", key } = {}) =>
  new Request("http://localhost/api/test", {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(key && { "idempotency-key": key }) },
    body: JSON.stringify(body),
  });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });

let transfers = 0;
const oldFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.endsWith("/auth/login")) return Response.json({ requestSuccessful: true, responseBody: { accessToken: "t", expiresIn: 3600 } });
  if (u.includes("/account/validate")) return Response.json({ requestSuccessful: true, responseBody: { accountName: "Hard Member" } });
  if (u.endsWith("/disbursements/single")) {
    transfers += 1;
    return Response.json({ requestSuccessful: true, responseBody: { status: "SUCCESS" } });
  }
  throw new Error("Unexpected external request: " + u);
};
after(async () => {
  globalThis.fetch = oldFetch;
  await pg.close();
});

test("uploaded images must really be JPEG or PNG", () => {
  const html = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");
  assert.equal(readImage({ mime: "image/png", data: html }), null);
  assert.equal(readImage({ mime: "image/jpeg", data: html }), null);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString("base64");
  assert.ok(readImage({ mime: "image/jpeg", data: jpeg }));
  assert.ok(readImage({ mime: "image/png", data: `data:image/png;base64,${png}` }));
  // The declared type must match the bytes.
  assert.equal(readImage({ mime: "image/png", data: jpeg }), null);
});

test("served uploads can never run as a page", async () => {
  const m = await makeMember();
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64");
  const [img] = await sql`insert into member_images (member_id, kind, mime, data) values (${m.id}, 'photo', 'image/jpeg', ${jpeg}) returning id`;
  const res = await profileImage(req(m.token, undefined, { method: "GET" }), ctx(img.id));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.match(res.headers.get("content-security-policy"), /sandbox/);
});

test("a wrong current password is a 403 (never a sign-out 401), and a change signs out other devices", async () => {
  const m = await makeMember({ password: "first pass 1" });
  const otherToken = "other-device".padEnd(40, "y");
  await sql`insert into member_sessions (token_hash, member_id, expires_at) values (${sha(otherToken)}, ${m.id}, now() + interval '1 day')`;

  const wrong = await changePassword(req(m.token, { current: "nope", password: "second pass 2" }));
  assert.equal(wrong.status, 403);
  assert.equal((await wrong.json()).code, "bad_password");

  const weak = await changePassword(req(m.token, { current: "first pass 1", password: "onlyletters" }));
  assert.equal(weak.status, 422);

  const ok = await changePassword(req(m.token, { current: "first pass 1", password: "second pass 2" }));
  assert.equal(ok.status, 200);
  const left = await sql`select token_hash from member_sessions where member_id = ${m.id}`;
  assert.deepEqual(left.map((r) => r.token_hash), [sha(m.token)]);
});

test("deleting an account needs the password again", async () => {
  const m = await makeMember({ password: "delete me 1" });
  const none = await deleteMe(req(m.token, { confirm: "DELETE" }, { method: "DELETE" }));
  assert.equal(none.status, 403);
  assert.equal((await none.json()).code, "password_required");
  const wrong = await deleteMe(req(m.token, { confirm: "DELETE", password: "guess" }, { method: "DELETE" }));
  assert.equal((await wrong.json()).code, "bad_password");
  assert.equal((await sql`select 1 from members where id = ${m.id}`).length, 1);
  const ok = await deleteMe(req(m.token, { confirm: "DELETE", password: "delete me 1" }, { method: "DELETE" }));
  assert.equal(ok.status, 200);
  assert.equal((await sql`select 1 from members where id = ${m.id}`).length, 0);
});

test("withdrawals need the password again; a replay of a made withdrawal does not", async () => {
  const m = await makeMember({ password: "money pass 1" });
  await sql`insert into wallets (member_id, balance_kobo) values (${m.id}, 1000000)`;
  const body = { amount: 500, bankCode: "001", accountNumber: "1234567890" };
  const key = "hardening-withdraw-0001";

  const none = await withdraw(req(m.token, body, { key }));
  assert.equal(none.status, 403);
  const wrong = await withdraw(req(m.token, { ...body, password: "guess" }, { key }));
  assert.equal((await wrong.json()).code, "bad_password");
  assert.equal(transfers, 0);

  const ok = await withdraw(req(m.token, { ...body, password: "money pass 1" }, { key }));
  assert.equal(ok.status, 200);
  assert.equal(transfers, 1);
  const replay = await withdraw(req(m.token, body, { key }));
  assert.equal(replay.status, 200);
  assert.equal(transfers, 1);
});

test("a wrong code can't be retried forever: resends keep the count, and the number locks", async () => {
  process.env.REVIEW_PHONE = "+2348019999999";
  process.env.REVIEW_CODE = "123456";
  const challenge = async () =>
    (await sql`insert into otp_challenges (purpose, phone, code_hash, expires_at, sent_at)
      values ('signin', ${process.env.REVIEW_PHONE}, 'pending', now() + interval '10 minutes', now() - interval '2 minutes') returning id`)[0].id;

  const a = await challenge();
  for (let i = 0; i < 3; i++) assert.ok((await consumeChallenge(a, "000000")).error);
  assert.equal((await resendChallenge(a)).ok, true);
  const [{ attempts }] = await sql`select attempts from otp_challenges where id = ${a}`;
  assert.equal(attempts, 3, "a resend must not refill the guesses");

  // Seven more wrong codes across fresh challenges reach the hourly cap for the number…
  for (let i = 0; i < 7; i++) await consumeChallenge(await challenge(), "000000");
  // …after which even the right code is refused until the hour passes.
  const locked = await consumeChallenge(await challenge(), "123456");
  assert.match(locked.error, /Too many wrong codes for this number/);
});

test("a leader can't reject a leader of their own rank or above", async () => {
  const captain = await makeMember();
  const coordinator = await makeMember();
  const ordinary = await makeMember({ status: "pending" });
  await sql`insert into leaders (member_id, level, state, lga, ward, ward_code, place_key)
    values (${captain.id}, 'ward', ${place.state}, ${place.lga}, ${place.ward}, ${place.wardCode}, ${place.wardCode})`;
  await sql`insert into leaders (member_id, level, state, place_key) values (${coordinator.id}, 'state', ${place.state}, ${place.state})`;

  const up = await review(req(captain.token, { action: "reject", note: "Not a real member" }), ctx(coordinator.id));
  assert.equal(up.status, 403);
  assert.equal((await sql`select status from members where id = ${coordinator.id}`)[0].status, "verified");

  const down = await review(req(captain.token, { action: "verify" }), ctx(ordinary.id));
  assert.equal(down.status, 200);
});

test("a rejected member loses the Leader console", async () => {
  const m = await makeMember({ status: "rejected" });
  await sql`insert into leaders (member_id, level, state, lga, ward, ward_code, place_key)
    values (${m.id}, 'ward', ${place.state}, ${place.lga}, 'Ward B', 'LAG-001-02', 'LAG-001-02')`;
  const res = await review(req(m.token, { action: "verify" }), ctx(1));
  assert.equal(res.status, 403);
  assert.equal((await res.json()).code, "not_leader");
});

