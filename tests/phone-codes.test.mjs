import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, pg } from './database.mjs';

/**
 * The journeys members take with texted codes switched on (PHONE_CODES=on):
 * join on the website and sign in to the app with a code, or register in the
 * app and confirm the phone with a code. KudiSMS is stubbed; nothing is sent.
 */

const sql = db();
sql.transaction ??= (queries) => Promise.all(queries);
const oldFetch = globalThis.fetch;
const texts = [];
globalThis.fetch = async (url, init) => {
  texts.push({ url: String(url), fields: Object.fromEntries(new URLSearchParams(String(init.body))) });
  return Response.json({ status: 'success', error_code: '000' });
};
Object.assign(process.env, {
  KUDISMS_API_KEY: 'kudi-token-journeys',
  KUDISMS_SENDER_ID: 'Valiant',
  NIN_HASH_SECRET: 'n'.repeat(64),
  MEMBER_AUTH_SECRET: 'm'.repeat(64),
  PHONE_CODES: 'on',
});
after(async () => {
  globalThis.fetch = oldFetch;
  await pg.close();
});

const { POST: join } = await import('../app/api/join/route.js');
const { POST: register } = await import('../app/api/mobile/v1/register/route.js');
const { POST: start } = await import('../app/api/mobile/v1/auth/start/route.js');
const { POST: verify } = await import('../app/api/mobile/v1/auth/verify/route.js');
const { POST: resend } = await import('../app/api/mobile/v1/auth/resend/route.js');
const { GET: config } = await import('../app/api/mobile/v1/config/route.js');

let ip = 0;
const post = (path, body) =>
  new Request('http://localhost' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': `10.9.0.${++ip}`, 'x-valiant-platform': 'android' }, body: JSON.stringify(body) });
const codeFor = (phone) => {
  const sms = texts.findLast((t) => t.fields.recipients === phone.slice(1));
  return /^(\d{6}) is your Valiant code/.exec(sms.fields.message)[1];
};
const place = { state: 'Anambra', lga: 'Aguata', ward: 'Achina I', wardCode: 'ANA-001-01', unitsAvailable: false };

test('the app is told that codes are on', async () => {
  assert.equal((await (await config()).json()).capabilities.phoneCodes, true);
});

test('a member who joined on the website signs in to the app with a texted code', async () => {
  const joined = await join(post('/api/join', { mode: 'details', name: 'Ifeoma Okeke', age: 31, phone: '0803 555 0101', occupation: 'Nurse', password: 'Website-pass-1', ...place }));
  assert.equal(joined.status, 200, JSON.stringify(await joined.clone().json()));
  const { reference } = await joined.json();

  // Any way of writing the number finds the same member, and a code is sent even though they have a password.
  const challenge = await (await start(post('/auth/start', { phone: '+234 803 555 0101' }))).json();
  assert.equal(challenge.method, 'code');
  assert.equal(challenge.hasPassword, true);
  assert.match(challenge.phoneMasked, /0101$/);
  const sms = texts.at(-1);
  assert.equal(sms.url, 'https://my.kudisms.net/api/corporate');
  assert.equal(sms.fields.recipients, '2348035550101');

  // A wrong code is refused and says how many tries are left.
  const wrong = await verify(post('/auth/verify', { challengeId: challenge.challengeId, code: codeFor('+2348035550101') === '000000' ? '111111' : '000000' }));
  assert.equal(wrong.status, 422);
  assert.match((await wrong.json()).error, /tries left/);

  const signedIn = await verify(post('/auth/verify', { challengeId: challenge.challengeId, code: codeFor('+2348035550101') }));
  assert.equal(signedIn.status, 200);
  const session = await signedIn.json();
  assert.equal(typeof session.token, 'string');
  assert.equal(session.isNew, false);
  assert.equal(session.member.reference, reference);
  assert.ok(session.communities.length > 0);
  const [row] = await sql`select phone_verified_at from members where reference = ${reference}`;
  assert.ok(row.phone_verified_at, 'the code proves the phone');

  // The same code can't be used twice.
  assert.equal((await verify(post('/auth/verify', { challengeId: challenge.challengeId, code: codeFor('+2348035550101') }))).status, 422);
});

test('a resent code replaces the first one', async () => {
  const challenge = await (await start(post('/auth/start', { phone: '08035550101' }))).json();
  const first = codeFor('+2348035550101');
  assert.equal((await resend(post('/auth/resend', { challengeId: challenge.challengeId }))).status, 429, 'too soon to resend');
  await sql`update otp_challenges set sent_at = now() - interval '1 minute' where id = ${challenge.challengeId}`;
  assert.equal((await resend(post('/auth/resend', { challengeId: challenge.challengeId }))).status, 200);
  const second = codeFor('+2348035550101');
  if (first !== second) assert.equal((await verify(post('/auth/verify', { challengeId: challenge.challengeId, code: first }))).status, 422);
  assert.equal((await verify(post('/auth/verify', { challengeId: challenge.challengeId, code: second }))).status, 200);
});

test('a number nobody registered is told to join, and no text is sent', async () => {
  const before = texts.length;
  const r = await start(post('/auth/start', { phone: '08035550999' }));
  assert.equal(r.status, 404);
  assert.equal((await r.json()).code, 'not_registered');
  assert.equal(texts.length, before);
});

test('registering in the app saves the member only once the texted code proves the phone', async () => {
  const details = { name: 'Musa Danjuma', nin: '23456789012', ninConsent: true, phone: '0807 555 0202', occupation: 'Farmer', category: 'regular', password: 'App-pass-2026', ...place };
  const held = await register(post('/register', details));
  assert.equal(held.status, 200, JSON.stringify(await held.clone().json()));
  const challenge = await held.json();
  assert.ok(challenge.challengeId);
  assert.equal(challenge.token, undefined);
  assert.equal((await sql`select count(*)::int as n from members where phone = '+2348075550202'`)[0].n, 0, 'not a member until the code');

  const r = await verify(post('/auth/verify', { challengeId: challenge.challengeId, code: codeFor('+2348075550202') }));
  assert.equal(r.status, 200);
  const session = await r.json();
  assert.equal(session.isNew, true);
  assert.ok(session.token);
  const [row] = await sql`select phone_verified_at, password_hash from members where phone = '+2348075550202'`;
  assert.ok(row.phone_verified_at);
  assert.match(row.password_hash, /^scrypt\$/, 'the password chosen in the app works later too');

  // Signing in again later: a new code.
  const again = await (await start(post('/auth/start', { phone: '08075550202' }))).json();
  assert.equal(again.method, 'code');
});

test('a number already registered on the website cannot register again in the app', async () => {
  const r = await register(post('/register', { name: 'Someone Else', nin: '34567890123', ninConsent: true, phone: '08035550101', occupation: 'Trader', category: 'regular', password: 'Other-pass-1', ...place }));
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'phone_registered');
});
