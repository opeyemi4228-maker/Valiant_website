import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, pg } from './database.mjs';
import { balanceOf, holdWithdrawal } from '../lib/wallet.js';
import { reconcileDeposit } from '../lib/deposit-reconciliation.js';
import { GET as paymentsCron } from '../app/api/cron/payments/route.js';

const sql = db();
process.env.MONNIFY_API_KEY = 'test'; process.env.MONNIFY_SECRET_KEY = 'test'; process.env.MONNIFY_CONTRACT_CODE = 'test';
process.env.CRON_SECRET = 'cron-secret-for-tests';

const [member] = await sql`insert into members(reference,phone,status,data) values ('VM-PAY-1','+2348000000101','verified','{"name":"Pay Member"}'::jsonb) returning *`;

/** Monnify's answers, by payment or transfer reference. */
const deposits = new Map();
const transfers = new Map();
let logins = 0, revokeNext = false, offline = false;
const oldFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = new URL(String(url));
  if (offline) throw new Error('network down');
  if (u.pathname.endsWith('/auth/login')) {
    logins++;
    return Response.json({ requestSuccessful: true, responseBody: { accessToken: `t${logins}`, expiresIn: 3600 } });
  }
  if (revokeNext) { revokeNext = false; return Response.json({ requestSuccessful: false, responseMessage: 'Unauthorized' }, { status: 401 }); }
  if (u.pathname.endsWith('/transactions/query')) {
    const t = deposits.get(u.searchParams.get('paymentReference'));
    return t ? Response.json({ requestSuccessful: true, responseBody: t })
      : Response.json({ requestSuccessful: false, responseMessage: 'Transaction not found', responseCode: '99' }, { status: 404 });
  }
  if (u.pathname.endsWith('/single/summary')) return Response.json({ requestSuccessful: true, responseBody: transfers.get(u.searchParams.get('reference')) });
  throw new Error('Unexpected external request: ' + u);
};
after(async () => { globalThis.fetch = oldFetch; await pg.close(); });

const pending = async (reference, naira, ageMinutes = 30) => {
  const [row] = await sql`insert into wallet_ledger(member_id,kind,amount_kobo,status,reference,created_at)
    values (${member.id},'deposit',${naira * 100},'pending',${reference},now() - make_interval(mins => ${ageMinutes})) returning *`;
  return row;
};
const status = async (reference) => (await sql`select status from wallet_ledger where reference = ${reference}`)[0].status;
const cron = (secret = process.env.CRON_SECRET) => paymentsCron(new Request('http://localhost/api/cron/payments', { headers: { authorization: `Bearer ${secret}` } }));

test('a paid checkout is credited once however many times it is checked', async () => {
  const row = await pending('dep-paid', 1500);
  deposits.set('dep-paid', { paymentReference: 'dep-paid', paymentStatus: 'PAID', amountPaid: 1500, transactionReference: 'MNFY-1' });
  const before = await balanceOf(member.id);
  assert.equal(await reconcileDeposit(row), 'success');
  assert.equal(await reconcileDeposit(row), 'success');
  assert.equal(await balanceOf(member.id), before + 150000);
});

test('an unpaid checkout stays pending for a day, then closes as abandoned', async () => {
  const fresh = await pending('dep-open', 800);
  deposits.set('dep-open', { paymentReference: 'dep-open', paymentStatus: 'PENDING' });
  assert.equal(await reconcileDeposit(fresh), 'pending');
  const old = await pending('dep-old', 800, 25 * 60);
  deposits.set('dep-old', { paymentReference: 'dep-old', paymentStatus: 'PENDING' });
  assert.equal(await reconcileDeposit(old), 'failed');
  assert.equal(await status('dep-old'), 'failed');
});

test('a checkout Monnify never saw closes only once it is stale; outages never fail a deposit', async () => {
  const fresh = await pending('dep-unseen', 500);
  await assert.rejects(reconcileDeposit(fresh), /not found/);
  assert.equal(await status('dep-unseen'), 'pending');
  const old = await pending('dep-unseen-old', 500, 25 * 60);
  offline = true;
  await assert.rejects(reconcileDeposit(old), /network down/);
  offline = false;
  assert.equal(await status('dep-unseen-old'), 'pending');
  assert.equal(await reconcileDeposit(old), 'failed');
});

test('a provider answer for a different reference is refused', async () => {
  const row = await pending('dep-mixup', 700);
  deposits.set('dep-mixup', { paymentReference: 'someone-else', paymentStatus: 'PAID', amountPaid: 700 });
  const before = await balanceOf(member.id);
  await assert.rejects(reconcileDeposit(row), /does not match/);
  assert.equal(await balanceOf(member.id), before);
});

test('a revoked Monnify token is replaced and the request retried once', async () => {
  const row = await pending('dep-token', 300);
  deposits.set('dep-token', { paymentReference: 'dep-token', paymentStatus: 'PENDING' });
  const signIns = logins;
  revokeNext = true;
  assert.equal(await reconcileDeposit(row), 'pending');
  assert.equal(logins, signIns + 1);
});

test('the payments cron needs the cron secret', async () => {
  assert.equal((await cron('wrong')).status, 401);
});

test('the payments cron settles forgotten deposits and withdrawals without sending money', async () => {
  await sql`update wallet_ledger set status = 'success' where status = 'pending'`;
  await sql`insert into wallets(member_id,balance_kobo) values (${member.id},1000000) on conflict (member_id) do update set balance_kobo = 1000000`;
  await pending('dep-cron', 2000);
  deposits.set('dep-cron', { paymentReference: 'dep-cron', paymentStatus: 'PAID', amountPaid: 2000, transactionReference: 'MNFY-3' });
  await pending('dep-cron-new', 2000, 1); // too recent: the app is still checking it
  const detail = { accountNumber: '0123456789', bankCode: '058' };
  await holdWithdrawal(member.id, { amountKobo: 50000, reference: 'wd-cron-failed', detail });
  await holdWithdrawal(member.id, { amountKobo: 30000, reference: 'wd-cron-ok', detail });
  await sql`update wallet_ledger set created_at = now() - interval '30 minutes' where reference like 'wd-cron-%'`;
  const shape = (reference, amount, s) => ({ reference, amount, currency: 'NGN', destinationAccountNumber: '0123456789', destinationBankCode: '058', status: s });
  transfers.set('wd-cron-failed', shape('wd-cron-failed', 500, 'FAILED'));
  transfers.set('wd-cron-ok', shape('wd-cron-ok', 300, 'SUCCESS'));

  const before = await balanceOf(member.id);
  const tally = await (await cron()).json();
  assert.deepEqual(tally.deposits, { success: 1, failed: 0, pending: 0, errors: 0 });
  assert.deepEqual(tally.withdrawals, { settled: 2, pending: 0, errors: 0 });
  assert.equal(await status('dep-cron-new'), 'pending');
  assert.equal(await status('wd-cron-ok'), 'success');
  assert.equal(await status('wd-cron-failed'), 'failed');
  // +₦2,000 deposit, +₦500 refunded failed withdrawal.
  assert.equal(await balanceOf(member.id), before + 200000 + 50000);

  // A second run changes nothing.
  const again = await (await cron()).json();
  assert.deepEqual(again.withdrawals, { settled: 0, pending: 0, errors: 0 });
  assert.equal(await balanceOf(member.id), before + 250000);
});
