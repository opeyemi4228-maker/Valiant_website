import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, pg } from './database.mjs';

/**
 * The super admin's Money and App activity pages: every figure is read from
 * the database, and no section quietly fails (each one logs and gives null
 * if its query breaks, so the test watches the log).
 */

const sql = db();
sql.transaction ??= (queries) => Promise.all(queries);
const errors = [];
const oldError = console.error;
console.error = (...a) => errors.push(a.join(' '));
after(async () => { console.error = oldError; await pg.close(); });

const { moneyOverview, appOverview, listTransactions, listDuesPayers } = await import('../lib/admin/platform.js');
const { periodOf } = await import('../lib/wallet.js');
const { can } = await import('../lib/admin/roles.js');

const period = periodOf();
const [a] = await sql`insert into members (reference, phone, data) values ('VM-SA-1', '+2348036660001', '{"name":"Amaka Obi","state":"Lagos"}'::jsonb) returning id`;
const [b] = await sql`insert into members (reference, phone, data) values ('VM-SA-2', '+2348036660002', '{"name":"Bello Musa","state":"Kano"}'::jsonb) returning id`;
await sql`insert into wallets (member_id, balance_kobo) values (${a.id}, 350000), (${b.id}, 0)`;
await sql`insert into wallet_ledger (member_id, kind, amount_kobo, status, reference, detail) values
  (${a.id}, 'deposit', 500000, 'success', 'sa-dep-1', '{}'),
  (${a.id}, 'dues', -200000, 'success', 'sa-dues-1', ${JSON.stringify({ period })}::jsonb),
  (${b.id}, 'deposit', 100000, 'success', 'sa-dep-2', '{}'),
  (${b.id}, 'withdrawal', -100000, 'pending', 'sa-wd-1', '{"bankName":"GTBank"}'),
  (${a.id}, 'deposit', 999900, 'failed', 'sa-dep-3', '{}')`;
await sql`insert into dues_charges (member_id, period, amount_kobo, shares, state, ledger_ref) values (${a.id}, ${period}, 200000, '{}'::jsonb, 'Lagos', 'sa-dues-1')`;
await sql`insert into treasuries (level, place_key, balance_kobo) values ('national', 'NG', 50000), ('state', 'Lagos', 40000) on conflict do nothing`;
await sql`insert into member_sessions (token_hash, member_id, expires_at, last_seen_at, platform, device) values ('sa-token-1', ${a.id}, now() + interval '30 days', now(), 'android', 'Samsung A14')`;
await sql`insert into member_devices (member_id, device, platform, expo_token) values (${a.id}, 'dev-1', 'android', 'ExponentPushToken[x]')`;
await sql`insert into posts (author_id, scope, scope_key, body, like_count, comment_count) values (${a.id}, 'nation', '', 'Hello Valiants', 3, 1)`;

test('only super admins see the app\'s money and activity', () => {
  for (const p of ['money.view', 'app.view']) {
    assert.equal(can({ role: 'super_admin' }, p), true);
    assert.equal(can({ role: 'admin' }, p), false);
    assert.equal(can({ role: 'coordinator', state: 'Lagos' }, p), false);
  }
});

test('money: wallets, deposits, withdrawals, dues and treasuries add up', async () => {
  const m = await moneyOverview();
  assert.deepEqual(errors, [], errors.join('\n'));
  assert.ok(m.wallets.held >= 350000);
  assert.ok(m.wallets.funded >= 1);
  assert.ok(m.flows.deposits >= 600000, 'failed deposits are not counted');
  assert.ok(m.flows.dues >= 200000);
  assert.ok(m.pending.withdrawals >= 1);
  assert.ok(m.pending.withdrawalsKobo >= 100000);
  assert.ok(m.pending.failed30 >= 1);
  assert.ok(m.dues.payers >= 1);
  assert.equal(m.duesTrend.length, 12);
  assert.equal(m.duesTrend.at(-1).period, period);
  assert.ok(m.treasuries.find((t) => t.level === 'national').kobo >= 50000);
});

test('transactions filter by kind and search, and dues payers list who paid', async () => {
  const deposits = await listTransactions({ kind: 'deposit' });
  assert.ok(deposits.length >= 3 && deposits.every((t) => t.kind === 'deposit'));
  const amaka = await listTransactions({ q: 'Amaka' });
  assert.ok(amaka.length >= 3 && amaka.every((t) => t.member.reference === 'VM-SA-1'));
  const pending = await listTransactions({ status: 'pending' });
  assert.ok(pending.some((t) => t.reference === 'sa-wd-1' && t.note === 'GTBank'));
  // A search can't break out of its pattern.
  assert.deepEqual(await listTransactions({ q: "%' or 1=1 --" }), []);
  const payers = await listDuesPayers(period);
  assert.ok(payers.some((p) => p.reference === 'VM-SA-1' && p.naira === 2000));
  assert.deepEqual(errors, [], errors.join('\n'));
});

test('app activity: sign-ins, phones and content', async () => {
  const a = await appOverview();
  assert.deepEqual(errors, [], errors.join('\n'));
  assert.ok(a.people.signed_in >= 1 && a.people.day >= 1);
  assert.ok(a.platforms.some((p) => p.platform === 'android' && p.push >= 1));
  assert.ok(a.content.posts >= 1 && a.content.likes >= 3);
  assert.equal(a.daily.length, 14);
  assert.ok(a.daily.at(-1).posts >= 1);
  assert.ok(a.recent.some((r) => r.reference === 'VM-SA-1' && r.device === 'Samsung A14'));
  for (const k of ['chats', 'calls', 'meetings', 'safety']) assert.ok(a[k], `${k} loaded`);
});
