import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { db, pg } from './database.mjs';
import { balanceOf } from '../lib/wallet.js';
import { monnifyReady } from '../lib/monnify.js';
import { accountFor, claimForCheck, closeAccount, creditTransfer, reconcileAccount, redact } from '../lib/reserved-accounts.js';
import { ninFingerprint } from '../lib/submissions.js';
import { POST as activate } from '../app/api/mobile/v1/wallet/account/route.js';
import { GET as wallet } from '../app/api/mobile/v1/wallet/route.js';
import { GET as cron } from '../app/api/cron/payments/route.js';
import { POST as webhook } from '../app/api/payments/monnify/webhook/route.js';

Object.assign(process.env, { MONNIFY_API_KEY: 'test', MONNIFY_SECRET_KEY: 'test', MONNIFY_CONTRACT_CODE: 'C1', CRON_SECRET: 'cron-secret-for-tests' });
const sql = db();
const NIN = '12345678901';
const ninOf = (m) => String(20000000000 + Number(m.id));

async function person(n, nin = null) {
  const token = String(n).repeat(40).slice(0, 40);
  const [m] = await sql`insert into members(reference,phone,status,nin_hash,data) values (${'VM-RSV-' + n},${'+23480000002' + n},'verified',${nin && ninFingerprint(nin).ninHash},${JSON.stringify({ name: 'Member ' + n })}::jsonb) returning *`;
  await sql`insert into member_sessions(token_hash,member_id,expires_at) values (${createHash('sha256').update(token).digest('hex')},${m.id},now()+interval '1 day')`;
  return { ...m, token };
}
const req = (m, body) => new Request('http://localhost/api', { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${m.token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
const open = (m, body) => activate(req(m, { consent: true, number: ninOf(m), ...body }));

/** A pretend Monnify. */
const provider = new Map(), list = new Map(), details = new Map(), closed = [];
let dropReply = false, seq = 1000000000, refuse = null, creates = 0, kycCalls = 0;
const ok = (responseBody) => Response.json({ requestSuccessful: true, responseBody });
const bad = (responseMessage, status = 400) => Response.json({ requestSuccessful: false, responseMessage, responseCode: '99' }, { status });
const oldFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url)), p = u.pathname, body = init.body ? JSON.parse(init.body) : null;
  if (p.endsWith('/auth/login')) return ok({ accessToken: 't', expiresIn: 3600 });
  if (refuse) return bad(refuse);
  if (p.endsWith('/kyc-info')) {
    kycCalls++;
    const held = provider.get(p.split('/').at(-2));
    // As Monnify's sandbox does: an ID the account already holds is refused.
    if (held.nin === body.nin) return bad('Invalid NIN provided');
    Object.assign(held, body);
    return ok({});
  }
  if (p.includes('/reserved-accounts/reference/')) { closed.push(p.split('/').pop()); return ok({}); }
  if (p.endsWith('/reserved-accounts/transactions')) return ok({ content: list.get(u.searchParams.get('accountReference')) ?? [], last: true });
  if (p.includes('/api/v2/transactions/')) return ok(details.get(decodeURIComponent(p.split('/').pop())));
  if (p.endsWith('/reserved-accounts')) {
    if (provider.has(body.accountReference)) return bad('You cannot reserve an account with the same reference', 422);
    creates++;
    const made = { accountReference: body.accountReference, customerEmail: body.customerEmail, accounts: [{ bankName: 'Wema bank', bankCode: '035', accountNumber: String(seq++), accountName: body.accountName }], nin: body.nin, sentBvn: 'bvn' in body };
    provider.set(body.accountReference, made);
    if (dropReply) { dropReply = false; return bad('Service is currently unavailable, Please try again later...', 503); }
    return ok(made);
  }
  if (p.includes('/reserved-accounts/')) return provider.has(p.split('/').pop()) ? ok(provider.get(p.split('/').pop())) : bad('Cannot find reserved account', 404);
  throw new Error('Unexpected external request: ' + u);
};
after(async () => { globalThis.fetch = oldFetch; await pg.close(); });

const pay = (m, ref, naira, extra = {}) => ({ transactionReference: ref, paymentStatus: 'PAID', amountPaid: naira, currencyCode: 'NGN', product: { type: 'RESERVED_ACCOUNT', reference: `wallet_${m.id}` }, ...extra });
const send = (eventData) => {
  const raw = JSON.stringify({ eventType: 'SUCCESSFUL_TRANSACTION', eventData });
  return webhook(new Request('http://localhost', { method: 'POST', headers: { 'monnify-signature': createHmac('sha512', 'test').update(raw).digest('hex') }, body: raw }));
};

const ada = await person(1), bayo = await person(2), chi = await person(3, NIN), dayo = await person(4), efe = await person(5);

test('no account is opened until the member gives an ID and agrees', async () => {
  const before = await (await wallet(req(ada))).json();
  assert.equal(before.account.status, 'needs_id');
  assert.deepEqual(before.accounts, []);
  assert.equal((await open(ada, { consent: false })).status, 422);
  assert.equal((await open(ada, { number: '123' })).status, 422);
  assert.equal((await open(ada, { type: 'passport' })).status, 422);
  assert.equal((await open(ada, { type: 'bvn' })).status, 422);
  assert.equal(creates, 0);
});

test('each member gets their own number, repeats change nothing, and the ID is never kept', async () => {
  const a = await (await open(ada)).json(), b = await (await open(bayo)).json();
  assert.equal(a.account.status, 'active');
  assert.notEqual(a.accounts[0].accountNumber, b.accounts[0].accountNumber);
  assert.equal((await open(ada)).status, 200);
  assert.equal(creates, 2);
  assert.ok(!JSON.stringify([a, await accountFor(ada.id)]).includes(ninOf(ada)));
  assert.equal(provider.get(`wallet_${ada.id}`).sentBvn, false);
});

test('two taps at once open one account', async () => {
  const before = creates;
  const rs = await Promise.all([open(efe), open(efe)]);
  assert.ok(rs.every((r) => r.status < 300));
  assert.equal(creates, before + 1);
  assert.equal((await sql`select 1 from reserved_accounts where member_id = ${efe.id}`).length, 1);
});

test('an account opened by a request that failed on the way back is recovered', async () => {
  const fay = await person(6), before = kycCalls;
  dropReply = true;
  const r = await open(fay);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).accounts.length, 1);
  assert.equal(kycCalls, before);
});

test("a NIN must be the member's own", async () => {
  assert.equal((await open(chi, { number: '10987654321' })).status, 422);
  assert.equal((await open(dayo, { number: NIN })).status, 409);
  assert.equal((await open(chi, { number: NIN })).status, 201);
});

test('a refused NIN is reported, not mistaken for an account that exists', async () => {
  refuse = 'NIN is invalid. Must be 11 digits';
  assert.equal((await open(dayo)).status, 422);
  refuse = 'Service down';
  assert.equal((await open(dayo)).status, 503);
  refuse = null;
  assert.equal(await accountFor(dayo.id), null);
  assert.ok(!redact(`NIN ${NIN} refused`).includes(NIN));
});

test('attempts are capped, so the form cannot be used to guess IDs', async () => {
  refuse = 'NIN is invalid';
  let last;
  for (let i = 0; i < 6; i++) last = await open(dayo);
  refuse = null;
  assert.equal(last.status, 429);
});

test('webhook and recovery check together credit a transfer once', async () => {
  const t = pay(ada, 'MNFY|A|1', 1500);
  list.set(`wallet_${ada.id}`, [t]); details.set(t.transactionReference, t);
  const row = await accountFor(ada.id);
  assert.equal((await send(t)).status, 200);
  assert.equal((await send(t)).status, 200);
  assert.deepEqual(await reconcileAccount(row), []);
  assert.equal(await balanceOf(ada.id), 150000);
});

test('a transfer with no webhook is recovered once, by the cron', async () => {
  const t = pay(bayo, 'MNFY|B|1', 700);
  list.set(`wallet_${bayo.id}`, [t, pay(bayo, 'MNFY|B|2', 900, { paymentStatus: 'PENDING' })]); details.set(t.transactionReference, t);
  const run = async () => (await cron(new Request('http://localhost', { headers: { authorization: 'Bearer cron-secret-for-tests' } }))).json();
  await sql`update reserved_accounts set checked_at = null`;
  assert.equal((await run()).transfers.credited, 1);
  assert.equal((await run()).transfers.checked, 0);
  await sql`update reserved_accounts set checked_at = null`;
  assert.equal((await run()).transfers.credited, 0);
  assert.equal(await balanceOf(bayo.id), 70000);
  // The webhook arriving late changes nothing.
  await send(t);
  assert.equal(await balanceOf(bayo.id), 70000);
});

test('a listed transfer that belongs to another account is refused', async () => {
  const t = pay(ada, 'MNFY|X|1', 5000);
  list.set(`wallet_${efe.id}`, [t]); details.set(t.transactionReference, t);
  await assert.rejects(reconcileAccount(await accountFor(efe.id)), /does not match/);
  assert.equal(await balanceOf(efe.id), 0);
});

test('incomplete or unpaid notices credit nothing', async () => {
  await assert.rejects(creditTransfer(pay(ada, undefined, 100)), /incomplete/);
  await assert.rejects(creditTransfer(pay(ada, 'MNFY|N', -1)), /incomplete/);
  await assert.rejects(creditTransfer(pay(ada, 'MNFY|N', 100, { currencyCode: 'USD' })), /naira/);
  assert.equal(await creditTransfer(pay(ada, 'MNFY|N', 100, { paymentStatus: 'FAILED' })), null);
  assert.equal(await balanceOf(ada.id), 150000);
});

test('money to an account with no member is recorded for staff, not lost', async () => {
  assert.equal((await send(pay({ id: 999999 }, 'MNFY|LOST', 400))).status, 200);
  const [row] = await sql`select * from wallet_ledger where reference = 'rsv_MNFY|LOST'`;
  assert.equal(row.status, 'failed');
  assert.equal(row.detail.reason, 'UNMATCHED_ACCOUNT');
});

test('sandbox numbers never appear, or take money, under the live contract', async () => {
  process.env.MONNIFY_CONTRACT_CODE = 'LIVE';
  assert.equal(await accountFor(ada.id), null);
  assert.equal((await (await wallet(req(ada))).json()).account.status, 'needs_id');
  assert.equal((await claimForCheck(10)).length, 0);
  process.env.MONNIFY_CONTRACT_CODE = 'C1';
  assert.ok(await accountFor(ada.id));
});

test('the live site refuses sandbox keys, addresses and webhooks', async () => {
  const t = pay(ada, 'MNFY|SANDBOX', 9999), key = process.env.MONNIFY_API_KEY;
  process.env.VERCEL_ENV = 'production';
  process.env.MONNIFY_BASE_URL = 'https://sandbox.monnify.com';
  assert.equal(monnifyReady(), false);
  assert.equal((await send(t)).status, 401);
  process.env.MONNIFY_BASE_URL = 'https://api.monnify.com';
  assert.equal(monnifyReady(), true);
  process.env.MONNIFY_API_KEY = 'MK_TEST_X';
  assert.equal(monnifyReady(), false);
  assert.equal((await send(t)).status, 401);
  process.env.MONNIFY_API_KEY = key;
  delete process.env.VERCEL_ENV; delete process.env.MONNIFY_BASE_URL;
  assert.equal(await balanceOf(ada.id), 150000);
});

test('deleting a membership closes its number, and says so when it cannot', async () => {
  assert.equal(await closeAccount(efe.id), true);
  assert.ok(closed.includes(`wallet_${efe.id}`));
  refuse = 'Service down';
  assert.equal(await closeAccount(ada.id), false);
  refuse = null;
  assert.equal(await closeAccount(dayo.id), true);
});
