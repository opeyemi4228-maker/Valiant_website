import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, pg } from './database.mjs';

/**
 * Members who join with their details give a date of birth; the age is worked
 * out from it on the server and kept up to date in the admin area.
 */

const sql = db();
sql.transaction ??= (queries) => Promise.all(queries);
Object.assign(process.env, { NIN_HASH_SECRET: 'n'.repeat(64), MEMBER_AUTH_SECRET: 'm'.repeat(64) });
after(() => pg.close());

const { POST: join } = await import('../app/api/join/route.js');
const { birthDate } = await import('../lib/registration.js');

let ip = 0, phone = 100;
const place = { state: 'Anambra', lga: 'Aguata', ward: 'Achina I', wardCode: 'ANA-001-01', unitsAvailable: false };
const send = (fields) =>
  join(new Request('http://localhost/api/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': `10.11.0.${++ip}` },
    body: JSON.stringify({ mode: 'details', name: 'Ngozi Adeyemi', phone: `0803 555 0${++phone}`, occupation: 'Teacher', password: 'Birthday-pass-1', ...place, ...fields }),
  }));

/** The date someone turning `years` today was born, as "YYYY-MM-DD". */
const yearsAgo = (years, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

test('only real, past calendar days are dates of birth', () => {
  assert.equal(birthDate('1990-07-14'), '1990-07-14');
  assert.equal(birthDate('2000-02-29'), '2000-02-29');
  for (const bad of ['1990-02-30', '1999-02-29', '1990-13-01', '1990-7-14', '14/07/1990', '', null, 19900714, '2999-01-01']) {
    assert.equal(birthDate(bad), null, String(bad));
  }
});

test('a date of birth is stored with the age it gives', async () => {
  const r = await send({ dateOfBirth: '1990-07-14' });
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const { reference } = await r.json();
  const [row] = await sql`select data from members where reference = ${reference}`;
  assert.equal(row.data.dateOfBirth, '1990-07-14');
  const now = new Date();
  const expected = now.getUTCFullYear() - 1990 - (now.getUTCMonth() < 6 || (now.getUTCMonth() === 6 && now.getUTCDate() < 14) ? 1 : 0);
  assert.equal(row.data.age, expected);
});

test('eighteen today is old enough; eighteen tomorrow is not', async () => {
  assert.equal((await send({ dateOfBirth: yearsAgo(18) })).status, 200);
  const r = await send({ dateOfBirth: yearsAgo(18, 1) });
  assert.equal(r.status, 422);
  assert.equal((await r.json()).errors.dateOfBirth, 'Members must be 18 or older.');
});

test('a missing, impossible or far-off date is refused against the date field', async () => {
  const cases = [
    [{}, 'Enter your date of birth.'],
    [{ dateOfBirth: '1990-02-30' }, 'Choose a real date of birth.'],
    [{ dateOfBirth: yearsAgo(-1) }, 'Choose a real date of birth.'],
    [{ dateOfBirth: '1890-01-01' }, 'Check the year you were born.'],
  ];
  for (const [fields, message] of cases) {
    const r = await send(fields);
    assert.equal(r.status, 422, JSON.stringify(fields));
    const { errors } = await r.json();
    assert.equal(errors.dateOfBirth, message);
    assert.equal(errors.age, undefined);
  }
});

test('app builds that still send an age are accepted', async () => {
  assert.equal((await send({ age: 40 })).status, 200);
  const r = await send({ age: 16 });
  assert.equal(r.status, 422);
  assert.equal((await r.json()).errors.age, 'Members must be 18 or older.');
});

test('the admin area works the age out from the date of birth, in the list and the statistics', async () => {
  const { listMembers, overview } = await import('../lib/admin/data.js');
  const admin = { role: 'owner' };
  const r = await send({ dateOfBirth: yearsAgo(30) });
  const { reference } = await r.json();
  // However old the stored age is, the admin view shows their age today.
  await sql`update members set data = data || '{"age": 5}'::jsonb where reference = ${reference}`;
  const { rows } = await listMembers(admin, { q: reference });
  assert.equal(rows[0].age, 30);
  assert.equal(rows[0].dateOfBirth, yearsAgo(30));
  const stats = await overview(admin);
  assert.ok(stats, 'overview runs with the date-of-birth age');
});
