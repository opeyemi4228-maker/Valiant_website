import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { db, pg } from './database.mjs';
import { periodOf } from '../lib/wallet.js';
import { GET as overview } from '../app/api/mobile/v1/lead/route.js';
import { GET as roster } from '../app/api/mobile/v1/lead/members/route.js';
import { POST as review } from '../app/api/mobile/v1/lead/members/[id]/route.js';
import { GET as exportCsv } from '../app/api/mobile/v1/lead/members/export/route.js';
import { GET as chapters } from '../app/api/mobile/v1/lead/chapters/route.js';
import { POST as appoint } from '../app/api/mobile/v1/lead/team/route.js';
import { DELETE as endSeat } from '../app/api/mobile/v1/lead/team/[id]/route.js';
import { GET as candidates } from '../app/api/mobile/v1/lead/team/candidates/route.js';
import { GET as monitor } from '../app/api/mobile/v1/lead/feed/route.js';
import { POST as dispatch } from '../app/api/mobile/v1/lead/dispatch/route.js';
import { GET as treasury } from '../app/api/mobile/v1/lead/treasury/route.js';
import { GET as treasuryExport } from '../app/api/mobile/v1/lead/treasury/export/route.js';
import { GET as leadMeetings, POST as callMeeting } from '../app/api/mobile/v1/lead/meetings/route.js';
import { POST as runMeeting, PATCH as editMeeting } from '../app/api/mobile/v1/lead/meetings/[id]/route.js';
import { GET as oneMeeting } from '../app/api/mobile/v1/lead/meetings/[id]/route.js';
import { GET as directory } from '../app/api/mobile/v1/lead/leaders/route.js';
import { GET as me } from '../app/api/mobile/v1/me/route.js';
import { GET as remind } from '../app/api/cron/meetings/route.js';

/**
 * Three seats at every level (Coordinator, Secretary, Finance Director), each
 * with its own job, and polling units as the fifth level.
 */

const sql = db();
process.env.CRON_SECRET = 'cron-secret-for-roles';
after(async () => pg.close());

let n = 0;
async function makeMember(name, place, status = 'verified') {
  n += 1;
  const ref = `VM-R-${String(n).padStart(3, '0')}`;
  const [m] = await sql`insert into members(reference, phone, status, data, last_seen_at)
    values (${ref}, ${`+23480300000${String(n).padStart(2, '0')}`}, ${status}, ${JSON.stringify({ name, category: 'regular', ...place })}::jsonb, now()) returning *`;
  const token = (`roletoken${n}` + 'x'.repeat(40)).slice(0, 40);
  await sql`insert into member_sessions(token_hash, member_id, expires_at) values (${createHash('sha256').update(token).digest('hex')}, ${m.id}, now() + interval '1 day')`;
  return { ...m, token };
}
const call = (who, { method = 'GET', body, url = 'http://localhost/api/test' } = {}) =>
  new Request(url, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${who.token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const json = async (res) => ({ status: res.status, body: await res.json() });

// Ekiti › Ado Ekiti › Ado 'A' Idofin (EKI-001-01) › unit 001, from INEC's register.
const unit = { state: 'Ekiti', lga: 'Ado Ekiti', ward: "Ado 'A' Idofin", wardCode: 'EKI-001-01', pollingUnit: 'Opposite High Court / G. R. A., Police I', pollingUnitCode: 'EKI-001-01-001' };
const unit2 = { ...unit, pollingUnit: 'Set Mango Area / G. R. A., Police II', pollingUnitCode: 'EKI-001-01-002' };
const efon = { state: 'Ekiti', lga: 'Efon', ward: 'Efon I', wardCode: 'EKI-002-01' };
const lagos = { state: 'Lagos', lga: 'Ikeja', ward: 'Ward A', wardCode: 'LAG-011-03' };

const national = await makeMember('Ngozi National', lagos);
const natSec = await makeMember('Nnamdi Secretary', lagos);
const coord = await makeMember('Sade Coordinator', efon);
const sec = await makeMember('Bisi Secretary', efon);
const fin = await makeMember('Femi Finance', unit2);
const puLead = await makeMember('Tunde Unit', unit);
const voter = await makeMember('Ayo Voter', unit);
const newcomer = await makeMember('New Comer', unit, 'pending');
const other = await makeMember('Kemi Other', unit2);

await sql`insert into leaders (member_id, level, place_key) values (${national.id}, 'national', 'NG')`;

const post = (who, body) => appoint(call(who, { method: 'POST', body }));

test('the National Coordinator appoints anyone: their own officers and a State Coordinator', async () => {
  let r = await json(await post(national, { memberId: natSec.id, level: 'national', role: 'secretary' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.appointment.title, 'National Secretary');
  r = await json(await post(national, { memberId: coord.id, level: 'state', role: 'coordinator', state: 'Ekiti' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  // A role that doesn't exist is refused.
  assert.equal((await post(national, { memberId: sec.id, level: 'state', role: 'treasurer', state: 'Ekiti' })).status, 422);
});

test('a State Coordinator appoints their Secretary and Finance Director, and anyone down to a polling unit', async () => {
  let r = await json(await post(coord, { memberId: sec.id, level: 'state', role: 'secretary', state: 'Ekiti' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r = await json(await post(coord, { memberId: fin.id, level: 'state', role: 'finance', state: 'Ekiti' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.appointment.title, 'State Finance Director');
  // One person per seat.
  r = await json(await post(coord, { memberId: other.id, level: 'state', role: 'secretary', state: 'Ekiti' }));
  assert.equal(r.status, 409);
  // Not a seat at another state, nor a national one.
  assert.equal((await post(coord, { memberId: other.id, level: 'state', role: 'secretary', state: 'Lagos' })).status, 403);
  assert.equal((await post(coord, { memberId: other.id, level: 'national', role: 'finance' })).status, 403);

  // Straight down to a polling unit; the appointee must live in it.
  const cands = await json(await candidates(call(coord, { url: 'http://localhost/x?level=pu&role=coordinator&state=Ekiti&lga=Ado%20Ekiti&wardCode=EKI-001-01&puCode=EKI-001-01-001' })));
  assert.equal(cands.status, 200, JSON.stringify(cands.body));
  assert.deepEqual(cands.body.candidates.map((c) => c.name).sort(), ['Ayo Voter', 'Tunde Unit']);
  assert.equal((await post(coord, { memberId: other.id, level: 'pu', role: 'coordinator', state: 'Ekiti', lga: 'Ado Ekiti', wardCode: 'EKI-001-01', puCode: 'EKI-001-01-001' })).status, 422);
  assert.equal((await post(coord, { memberId: puLead.id, level: 'pu', state: 'Ekiti', lga: 'Ado Ekiti', wardCode: 'EKI-001-01', puCode: 'EKI-001-01-999' })).status, 404);
  r = await json(await post(coord, { memberId: puLead.id, level: 'pu', role: 'coordinator', state: 'Ekiti', lga: 'Ado Ekiti', wardCode: 'EKI-001-01', puCode: 'EKI-001-01-001' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.appointment.title, 'Polling Unit Coordinator');
  assert.match(r.body.appointment.area, /, Ado 'A' Idofin Ward$/);
  assert.equal(r.body.appointment.place.pollingUnitCode, 'EKI-001-01-001');

  // The structure shows all three seats of a place.
  const units = await json(await chapters(call(coord, { url: 'http://localhost/x?lga=Ado%20Ekiti&wardCode=EKI-001-01' })));
  assert.equal(units.body.childLevel, 'pu');
  const first = units.body.seats.find((s) => s.key === 'EKI-001-01-001');
  assert.deepEqual(first.roles.map((x) => x.title), ['Polling Unit Coordinator', 'Polling Unit Secretary', 'Polling Unit Finance Director']);
  assert.equal(first.roles[0].holder.name, 'Tunde Unit');
  assert.equal(first.roles[0].canRemove, true);
  assert.equal(first.roles[1].canAppoint, true);
  const state = await json(await chapters(call(coord)));
  assert.deepEqual(state.body.here.roles.map((x) => [x.role, x.holder?.name ?? null, x.canAppoint]), [
    ['coordinator', 'Sade Coordinator', false],
    ['secretary', 'Bisi Secretary', false],
    ['finance', 'Femi Finance', false],
  ]);
});

test('each seat sees its own console: the profile says what it can do', async () => {
  const s = (await json(await me(call(sec)))).body.leader;
  assert.equal(s.title, 'State Secretary');
  assert.equal(s.role, 'secretary');
  assert.deepEqual(s.seats, []);
  assert.ok(s.can.includes('verify') && s.can.includes('meetings') && !s.can.includes('appoint') && !s.can.includes('treasury'));
  const f = (await json(await me(call(fin)))).body.leader;
  assert.equal(f.badge, 'SF');
  assert.ok(f.can.includes('treasury') && !f.can.includes('members') && !f.can.includes('meetings'));
  // Everyone has an overview.
  for (const who of [sec, fin, puLead]) assert.equal((await overview(call(who))).status, 200);
});

test('the Secretary keeps the register: verifies, exports and announces, but never appoints or moderates', async () => {
  const pending = await json(await roster(call(sec, { url: 'http://localhost/x?view=pending' })));
  assert.deepEqual(pending.body.members.map((m) => m.name), ['New Comer']);
  const v = await json(await review(call(sec, { method: 'POST', body: { action: 'verify' } }), ctx(newcomer.id)));
  assert.equal(v.body.member.status, 'verified');
  assert.equal((await exportCsv(call(sec))).status, 200);
  const d = await json(await dispatch(call(sec, { method: 'POST', body: { body: 'Registration drive at every polling unit this Saturday.' } })));
  assert.equal(d.status, 201);
  assert.match(d.body.post.dispatch, /^State Secretary/);

  const no = await json(await post(sec, { memberId: other.id, level: 'ward', role: 'coordinator', state: 'Ekiti', lga: 'Ado Ekiti', wardCode: 'EKI-001-01' }));
  assert.equal(no.status, 403);
  assert.equal(no.body.code, 'not_your_job');
  assert.equal((await monitor(call(sec))).status, 403);
  assert.equal((await treasury(call(sec))).status, 403);
  // Nor can a Secretary remove anyone.
  const [unitSeat] = await sql`select id from leaders where member_id = ${puLead.id} and ended_at is null`;
  assert.equal((await endSeat(call(sec, { method: 'DELETE', body: {} }), ctx(unitSeat.id))).status, 403);
});

test('the Finance Director keeps the money: dues collected, the treasury and the money report', async () => {
  await sql`insert into dues_charges (member_id, period, amount_kobo, shares, ward_code, lga_key, state, ledger_ref)
    values (${voter.id}, ${periodOf()}, 200000, '{"ward":100000,"lga":40000,"state":40000,"national":20000}'::jsonb, 'EKI-001-01', 'Ekiti|Ado Ekiti', 'Ekiti', 'dues_r_1')`;
  await sql`insert into treasuries (level, place_key, balance_kobo) values ('state', 'Ekiti', 40000)`;
  const t = await json(await treasury(call(fin)));
  assert.equal(t.status, 200, JSON.stringify(t.body));
  assert.equal(t.body.balance, 400);
  assert.equal(t.body.statement[0].share, 400);
  assert.equal(t.body.collection.paid, 1);
  assert.ok(t.body.collection.owing >= 4);
  const csv = await json(await treasuryExport(call(fin)));
  assert.equal(csv.status, 200);
  assert.match(csv.body.filename, /^dues-ekiti-state-/);
  assert.match(csv.body.csv, /"Ayo Voter"/);
  assert.equal(csv.body.total, 2000);
  // Not the register, meetings, or appointments.
  assert.equal((await roster(call(fin))).status, 403);
  assert.equal((await callMeeting(call(fin, { method: 'POST', body: { kind: 'meeting', title: 'Budget', startsAt: new Date(Date.now() + 86_400_000).toISOString(), minutes: 60, mode: 'room' } }))).status, 403);

  // A polling unit has no treasury: its leaders see what its members paid.
  const pu = await json(await treasury(call(puLead)));
  assert.equal(pu.body.hasTreasury, false);
  assert.equal(pu.body.balance, null);
  assert.equal(pu.body.statement[0].share, 2000);
});

test('meetings: the Secretary calls one, every officer below is invited, minutes are kept, reminders go out', async () => {
  const soon = new Date(Date.now() + 60 * 60_000).toISOString();
  const m = await json(await callMeeting(call(sec, { method: 'POST', body: { kind: 'meeting', title: 'Ekiti officers', startsAt: soon, minutes: 60, mode: 'room' } })));
  assert.equal(m.status, 201, JSON.stringify(m.body));
  assert.equal(m.body.meeting.calledBy.title, 'State Secretary');
  const id = m.body.meeting.id;
  // The Coordinator, the Finance Director and the polling unit's Coordinator are all told.
  const told = await sql`select member_id from notifications where target = ${`meeting:${id}`}`;
  assert.deepEqual(told.map((r) => String(r.member_id)).sort(), [coord.id, fin.id, puLead.id].map(String).sort());
  for (const who of [coord, fin, puLead]) {
    assert.ok((await json(await leadMeetings(call(who)))).body.meetings.some((x) => x.id === id));
  }
  // The Coordinator at the same seat can run it too; the Finance Director can't.
  assert.equal((await runMeeting(call(fin, { method: 'POST', body: { action: 'minutes', text: 'Nothing' } }), ctx(id))).status, 403);

  // An hour before, everyone invited is reminded once.
  const cron = () => remind(new Request('http://localhost/api/cron/meetings', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }));
  const first = await (await cron()).json();
  assert.equal(first.meetings, 1);
  assert.equal(first.told, 4);
  assert.equal((await (await cron()).json()).meetings, 0, 'once only');

  // Minutes wait for the meeting to start.
  assert.equal((await runMeeting(call(sec, { method: 'POST', body: { action: 'minutes', text: 'Agreed a drive.' } }), ctx(id))).status, 422);
  await sql`update meetings set starts_at = now() - interval '10 minutes' where id = ${id}`;
  await sql`insert into meeting_rsvps (meeting_id, member_id, answer, first_joined_at) values (${id}, ${puLead.id}, 'yes', now())`;
  const minutes = 'Agreed a registration drive in every polling unit. Finance to report dues collected next week.';
  const kept = await json(await runMeeting(call(coord, { method: 'POST', body: { action: 'minutes', text: minutes } }), ctx(id)));
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.equal(kept.body.meeting.minutesNote.text, minutes);
  assert.equal(kept.body.meeting.minutesNote.by, 'Sade Coordinator');
  // Those who came are told; everyone invited can read them.
  const [ready] = await sql`select body from notifications where member_id = ${puLead.id} and body like 'The minutes of%'`;
  assert.ok(ready);
  const seen = await json(await oneMeeting(call(puLead), ctx(id)));
  assert.equal(seen.body.meeting.minutesNote.text, minutes);

  // Rescheduling tells every invited officer, and a new time is reminded again.
  const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const moved = await json(await editMeeting(call(sec, { method: 'PATCH', body: { title: 'Ekiti officers', startsAt: later, minutes: 60, mode: 'room' } }), ctx(id)));
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.meeting.rescheduled, true);
  const changed = await sql`select member_id from notifications where body like 'Changed: Ekiti officers%'`;
  assert.equal(changed.length, 3);
  const [{ reminded_at }] = await sql`select reminded_at from meetings where id = ${id}`;
  assert.equal(reminded_at, null);
});

test('removal: a Coordinator ends their own officers; the leaders list shows every seat', async () => {
  const list = await json(await directory(call(national)));
  assert.deepEqual(list.body.leaders.map((l) => l.title), ['National Secretary', 'State Coordinator', 'State Secretary', 'State Finance Director', 'Polling Unit Coordinator']);
  assert.equal(list.body.leaders.find((l) => l.title === 'State Secretary').canRemove, true);
  const fromState = await json(await directory(call(coord)));
  assert.equal(fromState.body.leaders.find((l) => l.title === 'State Secretary').canRemove, true);
  assert.equal(fromState.body.leaders.find((l) => l.title === 'Polling Unit Coordinator').members, 3);

  const [finSeat] = await sql`select id from leaders where member_id = ${fin.id} and ended_at is null`;
  const [natSeat] = await sql`select id from leaders where member_id = ${natSec.id} and ended_at is null`;
  assert.equal((await endSeat(call(puLead, { method: 'DELETE', body: {} }), ctx(finSeat.id))).status, 403);
  assert.equal((await endSeat(call(coord, { method: 'DELETE', body: {} }), ctx(natSeat.id))).status, 403);
  assert.equal((await endSeat(call(coord, { method: 'DELETE', body: { reason: 'Rotation' } }), ctx(finSeat.id))).status, 200);
  assert.equal((await treasury(call(fin))).status, 403);
});
