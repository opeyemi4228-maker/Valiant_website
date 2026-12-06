import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { db, pg } from './database.mjs';
import { POST as repost } from '../app/api/mobile/v1/posts/[id]/repost/route.js';
import { GET as feed } from '../app/api/mobile/v1/feed/route.js';
import { POST as reportMember } from '../app/api/mobile/v1/members/[id]/report/route.js';
import { GET as history } from '../app/api/mobile/v1/wallet/history/route.js';
import { DELETE as forgetAccount } from '../app/api/mobile/v1/wallet/payout-accounts/[id]/route.js';
import { GET as dues } from '../app/api/cron/dues/route.js';
import { POST as startCall } from '../app/api/mobile/v1/calls/route.js';
import { PATCH as editMe } from '../app/api/mobile/v1/me/route.js';
import { POST as saveDevice } from '../app/api/mobile/v1/devices/route.js';
import { GET as rewards } from '../app/api/mobile/v1/rewards/route.js';
import { POST as register } from '../app/api/mobile/v1/register/route.js';
import { POST as signInWithPassword } from '../app/api/mobile/v1/auth/password/route.js';
import { POST as startSignIn } from '../app/api/mobile/v1/auth/start/route.js';
import { GET as appConfig } from '../app/api/mobile/v1/config/route.js';
import { inviterReference, readAccountFields, confirmEmail } from '../lib/accounts.js';
import { callUnlock, pairKey } from '../lib/chat.js';

const sql = db();
after(async () => pg.close());

async function makeMember(ref, phone, data, status = 'verified') {
  const [m] = await sql`insert into members(reference, phone, status, data) values (${ref}, ${phone}, ${status}, ${JSON.stringify(data)}::jsonb) returning *`;
  const token = (ref.replace(/\W/g, '') + 'x'.repeat(40)).slice(0, 40);
  await sql`insert into member_sessions(token_hash, member_id, expires_at) values (${createHash('sha256').update(token).digest('hex')}, ${m.id}, now() + interval '1 day')`;
  return { ...m, token };
}
const place = { state: 'Lagos', lga: 'Ikeja', ward: 'Ward A', wardCode: 'LAG-001-01' };
const ada = await makeMember('VM-T-ADA', '+2348010000001', { name: 'Ada Obi', ...place });
const bayo = await makeMember('VM-T-BAYO', '+2348010000002', { name: 'Bayo Ade', ...place });

const call = (who, { method = 'POST', body, url = 'http://localhost/api/test', headers = {} } = {}) =>
  new Request(url, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${who.token}`, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id), mid: String(id) }) });

test('reposting toggles once, counts, shows in my feed, and refuses my own post', async () => {
  const [post] = await sql`insert into posts(author_id, scope, scope_key, body) values (${bayo.id}, 'ward', 'LAG-001-01', 'Clean-up on Saturday') returning id`;
  const own = await repost(call(bayo), ctx(post.id));
  assert.equal(own.status, 422);
  let r = await (await repost(call(ada), ctx(post.id))).json();
  assert.deepEqual(r, { reposts: 1, reposted: true });
  const mine = await (await feed(call(ada, { method: 'GET', url: 'http://localhost/api/mobile/v1/feed?filter=mine' }))).json();
  assert.equal(mine.posts[0].id, String(post.id));
  assert.equal(mine.posts[0].repostedBy.isMe, true);
  r = await (await repost(call(ada), ctx(post.id))).json();
  assert.deepEqual(r, { reposts: 0, reposted: false });
  const [n] = await sql`select count(*)::int as n from notifications where member_id = ${bayo.id} and type = 'repost'`;
  assert.equal(n.n, 1);
});

test('a member report is queued once while open, and never about yourself', async () => {
  assert.equal((await reportMember(call(ada, { body: { reason: 'spam' } }), ctx(ada.id))).status, 422);
  assert.equal((await reportMember(call(ada, { body: { reason: 'nonsense' } }), ctx(bayo.id))).status, 422);
  assert.equal((await reportMember(call(ada, { body: { reason: 'harassment', details: 'Rude messages' } }), ctx(bayo.id))).status, 201);
  const again = await (await reportMember(call(ada, { body: { reason: 'spam' } }), ctx(bayo.id))).json();
  assert.equal(again.duplicate, true);
  const [n] = await sql`select count(*)::int as n from member_reports where reported_id = ${bayo.id}`;
  assert.equal(n.n, 1);
  const [told] = await sql`select count(*)::int as n from notifications where member_id = ${bayo.id} and body ilike '%report%'`;
  assert.equal(told.n, 0);
});

test('wallet history pages newest first; saved accounts can only be removed by their owner', async () => {
  for (let i = 0; i < 20; i++) {
    await sql`insert into wallet_ledger(member_id, kind, amount_kobo, status, reference) values (${ada.id}, 'deposit', ${10000 + i}, 'success', ${'hist-' + i})`;
  }
  const first = await (await history(call(ada, { method: 'GET', url: 'http://localhost/api/mobile/v1/wallet/history' }))).json();
  assert.equal(first.entries.length, 15);
  assert.ok(first.next);
  const second = await (await history(call(ada, { method: 'GET', url: `http://localhost/api/mobile/v1/wallet/history?before=${first.next}` }))).json();
  assert.equal(second.entries.length, 5);
  assert.equal(second.next, null);
  assert.ok(Number(first.entries[0].id) > Number(first.entries[14].id));

  const [acct] = await sql`insert into payout_accounts(member_id, bank_code, bank_name, account_number, account_name) values (${ada.id}, '058', 'GTBank', '0123456789', 'ADA OBI') returning id`;
  assert.equal((await forgetAccount(call(bayo, { method: 'DELETE' }), ctx(acct.id))).status, 404);
  assert.equal((await forgetAccount(call(ada, { method: 'DELETE' }), ctx(acct.id))).status, 200);
});

test('automatic dues: refuses without the cron secret, charges once a month, tells the short of funds once', async () => {
  process.env.CRON_SECRET = 'cron-secret-for-tests';
  assert.equal((await dues(new Request('http://localhost/api/cron/dues'))).status, 401);
  const realNow = Date.now;
  // The 28th of a month, noon in Lagos.
  Date.now = () => new Date('2026-11-28T11:00:00Z').getTime();
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [RealDate.now()])); }
    static now() { return RealDate.now(); }
  };
  try {
    await sql`insert into wallets(member_id, balance_kobo) values (${ada.id}, 500000) on conflict (member_id) do update set balance_kobo = 500000`;
    const req = () => new Request('http://localhost/api/cron/dues', { headers: { authorization: 'Bearer cron-secret-for-tests' } });
    const one = await (await dues(req())).json();
    assert.equal(one.paid, 1);  // Ada had ₦5,000
    assert.equal(one.short, 1); // Bayo had nothing
    const two = await (await dues(req())).json();
    assert.equal(two.paid + two.short, 0);
    const [w] = await sql`select balance_kobo from wallets where member_id = ${ada.id}`;
    assert.equal(Number(w.balance_kobo), 300000);
    const notes = await sql`select member_id, type from notifications where type in ('dues_deducted', 'dues_failed') order by member_id`;
    assert.deepEqual(notes.map((n) => n.type), ['dues_deducted', 'dues_failed']);
  } finally {
    globalThis.Date = RealDate;
    Date.now = realNow;
  }
});

test('direct calls stay locked until both sides have sent three messages', async () => {
  process.env.LIVEKIT_URL = 'wss://example.livekit.cloud';
  process.env.LIVEKIT_API_KEY = 'key';
  process.env.LIVEKIT_API_SECRET = 'secret-secret-secret-secret-secret';
  const [t] = await sql`insert into chat_threads(kind, pair_key) values ('direct', ${pairKey(ada.id, bayo.id)}) returning id`;
  await sql`insert into chat_members(thread_id, member_id) values (${t.id}, ${ada.id}), (${t.id}, ${bayo.id})`;
  for (let i = 0; i < 3; i++) await sql`insert into chat_messages(thread_id, sender_id, body) values (${t.id}, ${ada.id}, 'hi')`;
  assert.deepEqual(await callUnlock(t.id, ada.id, bayo.id), { mine: 0, theirs: 3 });
  const locked = await startCall(call(ada, { body: { threadId: String(t.id) } }));
  assert.equal(locked.status, 403);
  assert.equal((await locked.json()).code, 'call_locked');
  for (let i = 0; i < 3; i++) await sql`insert into chat_messages(thread_id, sender_id, body) values (${t.id}, ${bayo.id}, 'hello')`;
  assert.deepEqual(await callUnlock(t.id, ada.id, bayo.id), { mine: 0, theirs: 0 });
});

test('usernames are checked and unique', async () => {
  assert.equal((await editMe(call(ada, { method: 'PATCH', body: { username: 'Ad' } }))).status, 422);
  assert.equal((await editMe(call(ada, { method: 'PATCH', body: { username: 'admin' } }))).status, 422);
  const ok = await (await editMe(call(ada, { method: 'PATCH', body: { username: '@Ada_Obi', occupation: 'Nurse' } }))).json();
  assert.equal(ok.member.username, 'ada_obi');
  assert.equal(ok.member.occupation, 'Nurse');
  assert.equal((await editMe(call(bayo, { method: 'PATCH', body: { username: 'ada_obi' } }))).status, 409);
});

test('a push token moves to whoever signed in last on that phone', async () => {
  const token = 'ExponentPushToken[abcdefghijklmnop]';
  assert.equal((await saveDevice(call(ada, { body: { platform: 'android', device: 'phone-1', expoToken: token } }))).status, 200);
  assert.equal((await saveDevice(call(bayo, { body: { platform: 'android', device: 'phone-1', expoToken: token } }))).status, 200);
  const rows = await sql`select member_id from member_devices where expo_token = ${token}`;
  assert.deepEqual(rows.map((r) => String(r.member_id)), [String(bayo.id)]);
  assert.equal((await saveDevice(call(ada, { body: { platform: 'android', device: 'x', expoToken: 'not-a-token' } }))).status, 422);
});

test('invite codes look like VM-XXXXXX without 0/O/1/I, and both codes reach the inviter', async () => {
  const r = await (await rewards(call(ada, { method: 'GET' }))).json();
  assert.match(r.code, /^VM-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(r.link, `https://valiants.me/register?ref=${r.code}`);
  const again = await (await rewards(call(ada, { method: 'GET' }))).json();
  assert.equal(again.code, r.code);
  assert.equal(await inviterReference(r.code.toLowerCase()), 'VM-T-ADA');
  assert.equal(await inviterReference('VM-T-ADA'), 'VM-T-ADA');
  assert.equal(await inviterReference('VM-NOPE99'), null);
});

test('email sign-up: valid, unique, password needs a number; links work once', async () => {
  await sql`update members set email = 'ada@example.com' where id = ${ada.id}`;
  const taken = await readAccountFields({ email: 'ADA@example.com', password: 'password1' });
  assert.ok(taken.errors.email);
  const weak = await readAccountFields({ email: 'new@example.com', password: 'password' });
  assert.ok(weak.errors.password);
  const good = await readAccountFields({ email: 'new@example.com', password: 'password1', category: 'honorary' });
  assert.deepEqual(good.errors, {});
  assert.equal(good.category, 'regular'); // honorary is set by staff, not chosen
  assert.match(good.passwordHash, /^scrypt\$/);
  assert.equal(await confirmEmail('not-a-real-token-at-all-xx'), false);
});

test('with phone codes off, registering needs a password, saves at once and signs in', async () => {
  delete process.env.PHONE_CODES;
  assert.equal((await (await appConfig()).json()).capabilities.phoneCodes, false);
  const anon = { token: '' };
  const details = {
    name: 'Chiamaka Nwosu', nin: '12345678901', phone: '+2348010000077', email: 'chiamaka@example.com',
    category: 'regular', occupation: 'Teacher', state: 'Anambra', lga: 'Aguata', ward: 'Achina I', wardCode: 'ANA-001-01', unitsAvailable: false,
  };

  const noPassword = await register(call(anon, { body: details }));
  assert.equal(noPassword.status, 422);
  assert.ok((await noPassword.json()).errors.password);

  const joined = await register(call(anon, { body: { ...details, password: 'valiant2026' } }));
  assert.equal(joined.status, 200);
  const body = await joined.json();
  assert.equal(body.isNew, true);
  assert.equal(typeof body.token, 'string');
  assert.equal(body.challengeId, undefined); // no code step
  const [saved] = await sql`select password_hash, email from members where phone = '+2348010000077'`;
  assert.match(saved.password_hash, /^scrypt\$/);
  assert.equal(saved.email, 'chiamaka@example.com');

  const again = await register(call(anon, { body: { ...details, email: 'other@example.com', password: 'valiant2026' } }));
  assert.equal(again.status, 409);

  // Signing in: the phone or the email with the password; no code is offered.
  const byPhone = await signInWithPassword(call(anon, { body: { phone: '+2348010000077', password: 'valiant2026' } }));
  assert.equal(byPhone.status, 200);
  const byEmail = await signInWithPassword(call(anon, { body: { email: 'CHIAMAKA@example.com', password: 'valiant2026' } }));
  assert.equal(byEmail.status, 200);
  const wrong = await signInWithPassword(call(anon, { body: { phone: '+2348010000077', password: 'nope12345' } }));
  assert.equal(wrong.status, 401);
  const start = await startSignIn(call(anon, { body: { phone: '+2348010000077' } }));
  assert.equal((await start.json()).method, 'password');
  // A website member without a password is told who can help, not sent a code.
  const noPw = await startSignIn(call(anon, { body: { phone: ada.phone } }));
  assert.equal(noPw.status, 409);
  assert.equal((await noPw.json()).code, 'no_password');
});
