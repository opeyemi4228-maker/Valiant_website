import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { db, pg } from './database.mjs';
import { isoBirthdate, lookupNin, premblyReady } from '../lib/prembly.js';
import { checkNin, findByNin, nameMatches, ninVerified, openTicket, properName } from '../lib/nin-check.js';
import { ninFingerprint } from '../lib/submissions.js';
import { POST as joinWeb } from '../app/api/join/route.js';
import { POST as findWeb } from '../app/api/join/nin/route.js';
import { POST as findApp } from '../app/api/mobile/v1/register/nin/route.js';
import { POST as register } from '../app/api/mobile/v1/register/route.js';
import { POST as confirmNin } from '../app/api/mobile/v1/me/nin/route.js';
import { POST as startSignIn } from '../app/api/mobile/v1/auth/start/route.js';
import { POST as passwordSignIn } from '../app/api/mobile/v1/auth/password/route.js';
import { PATCH as editMe, DELETE as deleteMe } from '../app/api/mobile/v1/me/route.js';

const sql = db();
sql.transaction ??= (queries) => Promise.all(queries);
const oldFetch = globalThis.fetch, oldError = console.error;
const logs = [], calls = [];
console.error = (...a) => logs.push(a.join(' '));
let answer;
const record = (over = {}) => ({ status: true, response_code: '00', data: { firstname: 'GRACE', middlename: 'CHIMAMANDA', surname: 'AMANDA-OBI', birthdate: '23-05-1999', photo: 'SECRETPHOTO', telephoneno: 7082078516, residence_address: 'SECRETADDRESS', nok_surname: 'SECRETKIN', profession: 'TEACHER', residence_state: 'LAGOS', residence_lga: 'AGEGE', ...over } });
const notFound = { status: false, response_code: '01', verification: { reference: 'x' } };
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), init });
  if (answer instanceof Error) throw answer;
  const { http = 200, ...body } = answer;
  return Response.json(body, { status: http });
};
process.env.PREMBLY_SECRET_KEY = 'live_sk_unit';
after(async () => { globalThis.fetch = oldFetch; console.error = oldError; await pg.close(); });

const NAME = 'Grace Amanda-Obi';
let n = 0;
const nextNin = () => String(50000000000 + ++n);
const check = (over = {}) => { const nin = over.nin ?? nextNin(); return checkNin({ nin, ninHash: ninFingerprint(nin).ninHash, name: NAME, consent: true, ...over }); };
const place = { occupation: 'Teacher', state: 'Lagos', lga: 'Agege', ward: 'Darocha', wardCode: 'LAG-001-08', pollingUnitCode: 'LAG-001-08-002' };
let ip = 0;
const post = (path, body, headers = {}) => new Request('http://localhost' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': `10.0.0.${++ip}`, ...headers }, body: JSON.stringify(body) });
const phone = () => `0803000${String(1000 + ++n)}`;
const web = (over = {}) => joinWeb(post('/api/join', { mode: 'nin', name: NAME, nin: nextNin(), phone: phone(), ninConsent: true, password: 'Web-pass-123', ...place, ...over }));
const app = (over = {}) => register(post('/api/mobile/v1/register', { name: NAME, nin: nextNin(), phone: phone(), email: `m${n}@example.com`, password: 'Strong-pass-82!', category: 'regular', ninConsent: true, ...place, ...over }));

async function member(data = {}, nin = null) {
  const token = ('tok' + ++n + 'x'.repeat(40)).slice(0, 40);
  const [m] = await sql`insert into members(reference,phone,nin_hash,data) values (${'VM-P-' + n}, ${'+23490000' + (10000 + n)}, ${nin && ninFingerprint(nin).ninHash}, ${JSON.stringify({ name: NAME, ...data })}::jsonb) returning *`;
  await sql`insert into member_sessions(token_hash,member_id,expires_at) values (${createHash('sha256').update(token).digest('hex')},${m.id},now()+interval '1 day')`;
  return { ...m, auth: { authorization: `Bearer ${token}` } };
}
const mine = (m, body) => confirmNin(post('/api/mobile/v1/me/nin', { consent: true, ...body }, m.auth));

test('the request follows the documented contract', async () => {
  answer = record(); calls.length = 0;
  assert.equal((await lookupNin('12345678901')).status, 'found');
  const { url, init } = calls[0];
  assert.equal(url, 'https://api.prembly.com/api/v1/verification/api/nin/');
  assert.equal(init.headers['X-API-Key'], 'live_sk_unit');
  assert.deepEqual(JSON.parse(init.body), { number_nin: '12345678901' });
  assert.equal(init.redirect, 'error');
});

test('only a complete, successful, matching record counts as found', async () => {
  for (const a of [{ ...record(), status: false }, { ...record(), response_code: '02' }, { response_code: '03', status: false }, { http: 500, ...record() }, { http: 401, response_code: '01' }, { http: 500, ...notFound }, record({ birthdate: '31-02-1999' }), record({ surname: '' }), record({ nin: '99999999999' }), { ...record(), verification: { status: 'PENDING' } }, { status: true, response_code: '00' }, new Error('boom 12345678901')]) {
    answer = a;
    assert.equal((await lookupNin('12345678901')).status, 'unavailable');
  }
  answer = notFound; assert.equal((await lookupNin('12345678901')).status, 'not_found');
  answer = { http: 400, ...notFound }; assert.equal((await lookupNin('12345678901')).status, 'not_found');
});

test('birth dates', () => {
  assert.equal(isoBirthdate('23-05-1999'), '1999-05-23');
  assert.equal(isoBirthdate('1999-05-23'), '1999-05-23');
  for (const bad of ['', null, '99-99-1999', '5/5/99']) assert.equal(isoBirthdate(bad), null);
});

test('names match in any order, with accents and hyphens, but need surname and a given name', () => {
  const r = { firstname: 'OLÚWASEUN', middlename: 'ADE', surname: 'ADEBAYO' };
  for (const ok of ['Oluwaseun Adebayo', 'ADEBAYO Oluwaseun', 'Oluwaseun Ade-Bayo', 'Ade Adebayo']) assert.ok(nameMatches(ok, r), ok);
  for (const no of ['Adebayo Adebayo', 'Oluwaseun Ade', 'Adebayo Musa', 'Musa Bello', '']) assert.ok(!nameMatches(no, r), no);
  assert.ok(nameMatches('Obi Obi', { firstname: 'OBI', surname: 'OBI' }));
  assert.ok(!nameMatches('Obi Musa Ada', { firstname: 'Chi', surname: 'Obi' }));
});

test('consent, limits, under age, mismatch and not found stop a check; an outage does not', async () => {
  answer = record(); calls.length = 0;
  assert.equal((await check({ consent: undefined })).status, 422);
  assert.equal(calls.length, 0);
  assert.deepEqual((await check()).fields.ninCheck.status, 'matched');
  assert.ok((await check({ name: 'Musa Bello' })).errors.name);
  answer = record({ birthdate: `01-01-${new Date().getFullYear() - 10}` }); assert.equal((await check()).status, 422);
  answer = notFound; assert.ok((await check()).errors.nin);
  answer = new Error('down'); const out = await check();
  assert.equal(out.ok, true); assert.equal(out.fields.ninCheck.status, 'unavailable');
  answer = record(); const nin = nextNin();
  for (let i = 0; i < 5; i++) assert.ok((await check({ nin })).ok);
  assert.equal((await check({ nin })).status, 429);
  process.env.PREMBLY_DAILY_LIMIT = '1'; calls.length = 0;
  assert.equal((await check()).fields.ninCheck.status, 'unavailable');
  assert.equal(calls.length, 0);
  delete process.env.PREMBLY_DAILY_LIMIT;
});

test('joining on the website: matched is kept, refused is not saved, and no NIMC detail leaks', async () => {
  answer = record(); const nin = nextNin();
  const res = await web({ nin }); const body = await res.json();
  assert.equal(res.status, 200); assert.equal(body.ninVerified, true);
  const [row] = await sql`select * from members where reference = ${body.reference}`;
  assert.equal(row.status, 'verified'); assert.ok(row.reviewed_at); assert.equal(body.approved, true); assert.ok(ninVerified(row)); assert.ok(row.data.age >= 18);
  for (const secret of [nin, 'SECRETPHOTO', 'SECRETADDRESS', 'CHIMAMANDA', '1999', '7082078516']) assert.ok(!JSON.stringify(row).includes(secret) && !JSON.stringify(body).includes(secret), secret);
  calls.length = 0;
  assert.equal((await web({ nin })).status, 409); assert.equal(calls.length, 0);
  assert.equal((await web({ name: 'Grace' })).status, 422); assert.equal(calls.length, 0);
  const before = (await sql`select count(*)::int as c from members`)[0].c;
  assert.equal((await web({ name: 'Musa Bello' })).status, 422);
  answer = notFound; assert.equal((await web()).status, 422);
  assert.equal((await sql`select count(*)::int as c from members`)[0].c, before);
  answer = new Error('down'); assert.equal((await web()).status, 200);
});

test('joining in the app', async () => {
  answer = record(); let res = await app(); let body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body)); assert.equal(body.member.ninVerified, true); assert.equal(body.member.status, 'verified');
  answer = new Error('down'); body = await (await app()).json(); assert.equal(body.member.ninVerified, false); assert.equal(body.member.status, 'pending');
  answer = record(); calls.length = 0;
  assert.equal((await app({ ninConsent: false })).status, 422);
  assert.equal((await app({ password: undefined })).status, 422); assert.equal(calls.length, 0);
});

test('a member can confirm later, once, and only their own NIN', async () => {
  answer = record(); const nin = nextNin(), m = await member({}, nin);
  assert.equal((await mine(m, { nin: nextNin() })).status, 422);
  assert.equal((await mine(m, { nin, consent: false })).status, 422);
  const other = await member(); assert.equal((await mine(other, { nin })).status, 409);
  answer = new Error('down'); assert.equal((await mine(m, { nin })).status, 503);
  answer = record(); const ok = await mine(m, { nin }); assert.equal(ok.status, 200); const mineNow = (await ok.json()).member; assert.equal(mineNow.ninVerified, true); assert.equal(mineNow.status, 'verified');
  calls.length = 0; assert.equal((await mine(m, { nin })).status, 200); assert.equal(calls.length, 0);
  const late = await member(); const r = await (await mine(late, { nin: nextNin() })).json();
  assert.equal(r.member.ninVerified, true); assert.equal(r.member.ninLast4.length, 4);
  const edit = (w, body) => editMe(new Request('http://localhost/me', { method: 'PATCH', headers: { 'content-type': 'application/json', ...w.auth }, body: JSON.stringify(body) }));
  assert.equal((await edit(late, { name: 'Musa Bello' })).status, 422);
  assert.equal((await edit(late, { occupation: 'Nurse' })).status, 200);
  assert.ok(ninVerified((await sql`select * from members where id=${late.id}`)[0]));
  assert.equal((await edit(other, { name: 'New Name' })).status, 200);
});

const LINKED = '08031110000';
const linked = (over = {}) => record({ telephoneno: 8031110000, ...over });
const look = (body, f = findWeb) => f(post('/api/join/nin', { phone: LINKED, ninConsent: true, ...body }));

test('NIN and linked phone bring up the member, who joins approved with one paid check', async () => {
  answer = linked(); calls.length = 0; const nin = nextNin();
  const res = await look({ nin }); const d = await res.json();
  assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal(d.name, 'Grace Chimamanda Amanda-Obi'); assert.equal(d.state, 'Lagos'); assert.equal(d.lga, 'Agege'); assert.equal(d.lgaCode, 'LAG-001'); assert.equal(d.occupation, 'Teacher');
  for (const secret of [nin, 'SECRET', '23-05', '8031110000']) assert.ok(!JSON.stringify({ ...d, t: Buffer.from(d.ticket.split('.')[0], 'base64url').toString().replace('+2348031110000', '') }).includes(secret), secret);
  // A name sent alongside is ignored: the record's is used.
  const joined = await (await web({ nin, phone: LINKED, name: 'Musa Bello', ninTicket: d.ticket })).json();
  assert.equal(joined.approved, true, JSON.stringify(joined)); assert.equal(calls.length, 1);
  const [row] = await sql`select * from members where reference = ${joined.reference}`;
  assert.equal(row.data.name, 'Grace Chimamanda Amanda-Obi'); assert.equal(row.data.ninCheck.by, 'phone'); assert.equal(row.status, 'verified'); assert.equal(row.data.ninTicket, undefined);
  assert.equal((await sql`select 1 from audit_log where action='member.verified' and target=${joined.reference}`).length, 1);
  assert.equal((await look({ nin })).status, 409); assert.equal(calls.length, 1);
});

test('nothing is shown unless the phone is the linked one', async () => {
  for (const telephoneno of [8039999999, '', null, undefined, 'abc', '+2348039999999']) {
    answer = linked({ telephoneno });
    const res = await look({ nin: nextNin(), phone: phone().replace('0803', '0805') });
    const raw = await res.text();
    assert.equal(res.status, 422); assert.equal(JSON.parse(raw).code, 'type_name');
    for (const secret of ['GRACE', 'Grace', 'AMANDA', 'Lagos', 'ticket']) assert.ok(!raw.includes(secret), secret);
  }
  for (const telephoneno of ['08031110002', '+2348031110002', '2348031110002', 8031110002]) {
    answer = linked({ telephoneno });
    const nin = nextNin();
    assert.equal((await findByNin({ nin, ninHash: ninFingerprint(nin).ninHash, phone: '+2348031110002', consent: true })).ok, true);
  }
});

test('a ticket works only for its own NIN and phone, and cannot be altered or kept', async () => {
  answer = linked({ telephoneno: 8031110003 }); const nin = nextNin(), phone = '+2348031110003', ninHash = ninFingerprint(nin).ninHash;
  const { details: { ticket } } = await findByNin({ nin, ninHash, phone, consent: true });
  assert.equal(openTicket(ticket, { ninHash, phone }).age >= 18, true);
  assert.equal(openTicket(ticket, { ninHash: ninFingerprint(nextNin()).ninHash, phone }), null);
  assert.equal(openTicket(ticket, { ninHash, phone: '+2348031110009' }), null);
  const [payload, sig] = ticket.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), name: 'Musa Bello' })).toString('base64url');
  for (const bad of [`${forged}.${sig}`, payload, `${payload}.${'0'.repeat(64)}`, '', null, {}, 'x'.repeat(5000)]) assert.equal(openTicket(bad, { ninHash, phone }), null);
  const now = Date.now; Date.now = () => now() + 31 * 60_000;
  try { assert.equal(openTicket(ticket, { ninHash, phone }), null); } finally { Date.now = now; }
  process.env.PREMBLY_SECRET_KEY = 'test_sk_unit'; assert.equal(openTicket(ticket, { ninHash, phone }), null); process.env.PREMBLY_SECRET_KEY = 'live_sk_unit';
  const res = await web({ nin, phone: '08031110003', ninTicket: `${forged}.${sig}` });
  assert.equal(res.status, 422); assert.ok((await res.json()).errors.nin);
});

test('looking up in the app, and what stops a lookup', async () => {
  answer = linked({ telephoneno: 8031110004 }); const nin = nextNin();
  const d = await (await look({ nin, phone: '08031110004' }, findApp)).json();
  const body = await (await app({ nin, phone: '08031110004', name: undefined, ninTicket: d.ticket })).json();
  assert.equal(body.member?.status, 'verified', JSON.stringify(body)); assert.equal(body.member.name, 'Grace Chimamanda Amanda-Obi');
  calls.length = 0;
  assert.equal((await look({ nin: '123', phone: '08031110005' })).status, 422);
  assert.equal((await look({ nin: nextNin(), phone: '08031110005', ninConsent: false })).status, 422);
  assert.equal(calls.length, 0);
  answer = linked({ telephoneno: 8031110005, birthdate: `01-01-${new Date().getFullYear() - 10}` }); assert.equal((await look({ nin: nextNin(), phone: '08031110005' })).status, 422);
  answer = new Error('down'); const down = await look({ nin: nextNin(), phone: '08031110005' }); assert.equal(down.status, 503); assert.equal((await down.json()).code, 'type_name');
  for (let i = 0; i < 6; i++) await look({ nin: nextNin(), phone: '08031110006' });
  assert.equal((await look({ nin: nextNin(), phone: '08031110006' })).status, 429);
});

test('a rejection is not undone by a NIN match, or by deleting and joining again', async () => {
  answer = record(); const nin = nextNin(), m = await member({}, nin);
  await sql`update members set status = 'rejected' where id = ${m.id}`;
  assert.equal((await (await mine(m, { nin })).json()).member.status, 'rejected');
  const gone = await deleteMe(new Request('http://localhost/me', { method: 'DELETE', headers: { 'content-type': 'application/json', ...m.auth }, body: JSON.stringify({ confirm: 'DELETE' }) }));
  assert.equal(gone.status, 200);
  const again = await (await web({ nin })).json();
  assert.equal(again.approved, false); assert.equal(again.ninVerified, true);
});

test('a website member signs in to the app with the password they chose', async () => {
  answer = record(); const p = phone();
  assert.equal((await web({ phone: p, password: undefined })).status, 422);
  assert.equal((await web({ phone: p, password: 'short' })).status, 422);
  const joined = await (await web({ phone: p })).json();
  assert.ok(joined.reference, JSON.stringify(joined));
  const start = await (await startSignIn(post('/auth/start', { phone: p }))).json();
  assert.equal(start.method, 'password');
  const signed = await (await passwordSignIn(post('/auth/password', { phone: p, password: 'Web-pass-123' }))).json();
  assert.ok(signed.token); assert.equal(signed.member.reference, joined.reference); assert.equal(signed.member.status, 'verified');
  assert.equal((await passwordSignIn(post('/auth/password', { phone: p, password: 'Wrong-pass-1' }))).status, 401);
});

test('names from the register read properly', () => {
  assert.equal(properName("  ADE  O'NEIL AMANDA-OBI "), "Ade O'Neil Amanda-Obi");
  assert.equal(properName('ỌLÁ ÉNÍ'), 'Ọlá Éní');
});

test('sandbox people approve nobody', async () => {
  process.env.PREMBLY_SECRET_KEY = 'test_sk_unit'; answer = linked({ nin: '56182742701' }); const nin = nextNin();
  const d = await (await look({ nin, phone: '08031110007' })).json();
  const body = await (await web({ nin, phone: '08031110007', ninTicket: d.ticket })).json();
  assert.equal(body.approved, false); assert.equal(body.ninVerified, true);
  process.env.PREMBLY_SECRET_KEY = 'live_sk_unit';
});

test('sandbox answers never count on the live site, and nothing sensitive is logged', async () => {
  process.env.PREMBLY_SECRET_KEY = 'test_sk_unit'; answer = record({ nin: '56182742701' });
  const { fields } = await check(); assert.equal(fields.ninCheck.sandbox, true);
  const row = { nin_hash: 'x', data: fields };
  assert.equal(ninVerified(row), true);
  process.env.VERCEL_ENV = 'production';
  assert.equal(ninVerified(row), false); assert.equal(premblyReady(), false);
  delete process.env.VERCEL_ENV; delete process.env.PREMBLY_SECRET_KEY;
  calls.length = 0; assert.deepEqual(await check({ consent: false }), { ok: true, fields: {} }); assert.equal(calls.length, 0);
  assert.doesNotMatch(logs.join('\n'), /\d{11}|GRACE|AMANDA|SECRET|_sk_/);
});
