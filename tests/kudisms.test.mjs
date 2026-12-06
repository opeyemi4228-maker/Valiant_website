import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, pg } from './database.mjs';
import { consumeChallenge, startChallenge } from '../lib/member-auth.js';

const sql = db();
sql.transaction ??= (queries) => Promise.all(queries);
const oldFetch = globalThis.fetch, oldError = console.error;
const calls = [], logs = [];
let answer = { status: 'success', error_code: '000', msg: 'Message received Successfully' };
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), init, fields: Object.fromEntries(new URLSearchParams(String(init.body))) });
  if (answer instanceof Error) throw answer;
  const { http = 200, ...body } = answer;
  return Response.json(body, { status: http });
};
console.error = (...a) => logs.push(a.join(' '));
Object.assign(process.env, { KUDISMS_API_KEY: 'kudi-token-unit', KUDISMS_SENDER_ID: 'Valiant' });
after(async () => { globalThis.fetch = oldFetch; console.error = oldError; await pg.close(); });

const PHONE = '+2348031234567';
const lastCode = () => calls.at(-1).fields.otp ?? /^(\d{6}) is your Valiant code/.exec(calls.at(-1).fields.message)[1];

test('a code goes out on the corporate route, and the texted code signs in', async () => {
  const c = await startChallenge({ purpose: 'signin', phone: PHONE });
  assert.ok(c?.id);
  const { url, init, fields } = calls.at(-1);
  assert.equal(url, 'https://my.kudisms.net/api/corporate');
  assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error');
  assert.deepEqual(Object.keys(fields).sort(), ['message', 'recipients', 'senderID', 'token']);
  assert.equal(fields.recipients, '2348031234567'); assert.equal(fields.senderID, 'Valiant'); assert.equal(fields.token, 'kudi-token-unit');
  assert.ok((await consumeChallenge(c.id, lastCode())).challenge);
});

test('with an approved OTP template, the OTP route carries the code', async () => {
  Object.assign(process.env, { KUDISMS_APP_NAME_CODE: 'APP1', KUDISMS_TEMPLATE_CODE: 'TPL1' });
  try {
    const c = await startChallenge({ purpose: 'signin', phone: PHONE });
    const { url, fields } = calls.at(-1);
    assert.equal(url, 'https://my.kudisms.net/api/otp');
    assert.equal(fields.appnamecode, 'APP1'); assert.equal(fields.templatecode, 'TPL1'); assert.match(fields.otp, /^\d{6}$/);
    assert.equal(fields.message, undefined);
    assert.ok((await consumeChallenge(c.id, fields.otp)).challenge);
  } finally {
    delete process.env.KUDISMS_APP_NAME_CODE; delete process.env.KUDISMS_TEMPLATE_CODE;
  }
});

test('a refusal or outage sends nothing usable and leaves no challenge behind', async () => {
  const before = (await sql`select count(*)::int as n from otp_challenges`)[0].n;
  for (const a of [{ status: 'error', error_code: '109', msg: 'not enough credit balance' }, { http: 401, status: 'error', error_code: '100', msg: 'Token provided is invalid.' }, { status: 'success', error_code: '188' }, { http: 500 }, new Error('down')]) {
    answer = a;
    assert.equal(await startChallenge({ purpose: 'signin', phone: PHONE }), null);
  }
  answer = { status: 'success', error_code: '000' };
  assert.equal((await sql`select count(*)::int as n from otp_challenges`)[0].n, before);
  assert.match(logs.join('\n'), /error 109, not enough credit/);
  assert.match(logs.join('\n'), /error 100, token is invalid/);
});

test('only Nigerian numbers are texted, and logs never hold a code or the key', async () => {
  const sent = calls.length;
  assert.equal(await startChallenge({ purpose: 'signin', phone: '+447700900123' }), null);
  assert.equal(calls.length, sent);
  assert.doesNotMatch(logs.join('\n'), /\b\d{6}\b|kudi-token-unit|2348031234567/);
});

test('a member signs in either way, and a forgotten password is reset after a code sign-in', async () => {
  const { POST: start } = await import('../app/api/mobile/v1/auth/start/route.js');
  const { POST: verify } = await import('../app/api/mobile/v1/auth/verify/route.js');
  const { POST: withPassword } = await import('../app/api/mobile/v1/auth/password/route.js');
  const { POST: setPassword } = await import('../app/api/mobile/v1/me/password/route.js');
  const { hashPassword } = await import('../lib/admin/password.mjs');
  let ip = 0;
  const post = (path, body, headers = {}) => new Request('http://localhost' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': `10.7.0.${++ip}`, ...headers }, body: JSON.stringify(body) });
  const phone = '+2348035550001';
  await sql`insert into members (reference, phone, status, password_hash, data) values ('VM-KUDI-1', ${phone}, 'verified', ${await hashPassword('Old-pass-123')}, '{"name":"Ada Obi"}'::jsonb)`;
  await sql`insert into members (reference, phone, data) values ('VM-KUDI-2', '+2348035550002', '{"name":"Bayo Ade"}'::jsonb)`;
  process.env.PHONE_CODES = 'on';
  try {
    // By password.
    const byPassword = await (await withPassword(post('/auth/password', { phone, password: 'Old-pass-123' }))).json();
    assert.ok(byPassword.token);
    // That session may not change the password without the old one.
    const auth = (t) => ({ authorization: `Bearer ${t}` });
    let r = await setPassword(post('/me/password', { password: 'New-pass-456' }, auth(byPassword.token)));
    assert.equal(r.status, 403); assert.equal((await r.json()).code, 'current_required');

    // By code: a code is texted, and the texted code signs in.
    const challenge = await (await start(post('/auth/start', { phone }))).json();
    assert.equal(challenge.method, 'code'); assert.equal(challenge.hasPassword, true);
    const byCode = await (await verify(post('/auth/verify', { challengeId: challenge.challengeId, code: lastCode() }))).json();
    assert.ok(byCode.token);
    // Forgot the password: the fresh code session sets a new one without it.
    r = await setPassword(post('/me/password', { password: 'New-pass-456' }, auth(byCode.token)));
    assert.equal(r.status, 200);
    assert.equal((await withPassword(post('/auth/password', { phone, password: 'Old-pass-123' }))).status, 401);
    assert.ok((await (await withPassword(post('/auth/password', { phone, password: 'New-pass-456' }))).json()).token);
    // A wrong current password is still refused.
    assert.equal((await setPassword(post('/me/password', { password: 'Other-pass-789', current: 'nope' }, auth(byCode.token)))).status, 403);
    // Fifteen minutes on, the old one is needed again.
    await sql`update rate_hits set at = now() - interval '16 minutes' where key like 'code-signin:%'`;
    assert.equal((await setPassword(post('/me/password', { password: 'Other-pass-789' }, auth(byCode.token)))).status, 403);

    // A member with no password is pointed to a code.
    r = await withPassword(post('/auth/password', { phone: '+2348035550002', password: 'Any-pass-123' }));
    assert.equal(r.status, 409); assert.equal((await r.json()).code, 'no_password');
    assert.equal((await (await start(post('/auth/start', { phone: '+2348035550002' }))).json()).method, 'code');
  } finally {
    delete process.env.PHONE_CODES;
  }
});

test('an account with money in its wallet, or a withdrawal on its way, cannot be deleted', async () => {
  const { DELETE: deleteMe } = await import('../app/api/mobile/v1/me/route.js');
  const { createHash } = await import('node:crypto');
  const [m] = await sql`insert into members (reference, phone, data) values ('VM-KUDI-3', '+2348035550003', '{"name":"Chi Eze"}'::jsonb) returning id`;
  const token = 'wallet-delete-token-' + 'x'.repeat(30);
  await sql`insert into member_sessions (token_hash, member_id, expires_at) values (${createHash('sha256').update(token).digest('hex')}, ${m.id}, now() + interval '1 day')`;
  const del = () => deleteMe(new Request('http://localhost/me', { method: 'DELETE', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ confirm: 'DELETE' }) }));
  await sql`insert into wallets (member_id, balance_kobo) values (${m.id}, 150000)`;
  let r = await del();
  assert.equal(r.status, 409); assert.match((await r.json()).error, /₦1,500\.00/);
  await sql`update wallets set balance_kobo = 0 where member_id = ${m.id}`;
  await sql`insert into wallet_ledger (member_id, kind, amount_kobo, status, reference) values (${m.id}, 'withdrawal', -150000, 'pending', 'wd-kudi-3')`;
  assert.equal((await del()).status, 409);
  await sql`update wallet_ledger set status = 'success' where reference = 'wd-kudi-3'`;
  assert.equal((await del()).status, 200);
  assert.equal((await sql`select 1 from members where id = ${m.id}`).length, 0);
});
