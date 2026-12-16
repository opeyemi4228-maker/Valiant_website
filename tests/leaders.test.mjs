import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { db, pg } from './database.mjs';
import { periodOf } from '../lib/wallet.js';
import { GET as overview } from '../app/api/mobile/v1/lead/route.js';
import { GET as roster } from '../app/api/mobile/v1/lead/members/route.js';
import { GET as oneMember, POST as review } from '../app/api/mobile/v1/lead/members/[id]/route.js';
import { GET as exportCsv } from '../app/api/mobile/v1/lead/members/export/route.js';
import { GET as chapters } from '../app/api/mobile/v1/lead/chapters/route.js';
import { POST as appoint } from '../app/api/mobile/v1/lead/team/route.js';
import { DELETE as endSeat } from '../app/api/mobile/v1/lead/team/[id]/route.js';
import { GET as candidates } from '../app/api/mobile/v1/lead/team/candidates/route.js';
import { GET as monitor } from '../app/api/mobile/v1/lead/feed/route.js';
import { POST as moderate } from '../app/api/mobile/v1/lead/feed/[id]/route.js';
import { POST as dispatch } from '../app/api/mobile/v1/lead/dispatch/route.js';
import { GET as treasury } from '../app/api/mobile/v1/lead/treasury/route.js';
import { GET as leadMeetings, POST as callMeeting } from '../app/api/mobile/v1/lead/meetings/route.js';
import { POST as runMeeting } from '../app/api/mobile/v1/lead/meetings/[id]/route.js';
import { GET as myMeetings } from '../app/api/mobile/v1/meetings/route.js';
import { POST as rsvp } from '../app/api/mobile/v1/meetings/[id]/route.js';
import { GET as me } from '../app/api/mobile/v1/me/route.js';
import { POST as move } from '../app/api/mobile/v1/me/place/route.js';
import { GET as feed } from '../app/api/mobile/v1/feed/route.js';
import { GET as directory } from '../app/api/mobile/v1/lead/leaders/route.js';
import { GET as activity } from '../app/api/mobile/v1/lead/activity/route.js';
import { POST as room } from '../app/api/mobile/v1/meetings/[id]/room/route.js';
import { POST as addTranscript } from '../app/api/mobile/v1/meetings/[id]/transcript/route.js';
import { GET as report } from '../app/api/mobile/v1/meetings/[id]/report/route.js';
import { PATCH as editMeeting, GET as oneMeeting } from '../app/api/mobile/v1/lead/meetings/[id]/route.js';
import { GET as areas } from '../app/api/mobile/v1/lead/areas/route.js';
import { GET as leaderboard } from '../app/api/mobile/v1/lead/leaderboard/route.js';
import { staffAppoint, staffEnd, listLeadership } from '../lib/admin/leaders.js';
import { POST as reportMember } from '../app/api/mobile/v1/members/[id]/report/route.js';

const sql = db();
after(async () => pg.close());

let n = 0;
async function makeMember(name, place, status = 'verified') {
  n += 1;
  const ref = `VM-L-${String(n).padStart(3, '0')}`;
  const [m] = await sql`insert into members(reference, phone, status, data, last_seen_at)
    values (${ref}, ${`+23480200000${String(n).padStart(2, '0')}`}, ${status}, ${JSON.stringify({ name, ...place })}::jsonb, now()) returning *`;
  const token = (`leadertoken${n}` + 'x'.repeat(40)).slice(0, 40);
  await sql`insert into member_sessions(token_hash, member_id, expires_at) values (${createHash('sha256').update(token).digest('hex')}, ${m.id}, now() + interval '1 day')`;
  return { ...m, token };
}
const call = (who, { method = 'GET', body, url = 'http://localhost/api/test' } = {}) =>
  new Request(url, {
    method,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${who.token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });
const json = async (res) => ({ status: res.status, body: await res.json() });

// Real seats from INEC's register: Ekiti › Ado Ekiti › Ado 'A' Idofin (EKI-001-01).
const wardA = { state: 'Ekiti', lga: 'Ado Ekiti', ward: "Ado 'A' Idofin", wardCode: 'EKI-001-01' };
const wardB = { state: 'Ekiti', lga: 'Ado Ekiti', ward: "Ado 'B' Inisa", wardCode: 'EKI-001-02' };
const efon = { state: 'Ekiti', lga: 'Efon', ward: 'Efon I', wardCode: 'EKI-002-01' };
const lagos = { state: 'Lagos', lga: 'Ikeja', ward: 'Ward A', wardCode: 'LAG-011-03' };

const chinedu = await makeMember('Chinedu Okafor', lagos);
const sola = await makeMember('Sola Ekiti', efon);
const lanre = await makeMember('Lanre Ado', wardB);
const wale = await makeMember('Wale Idofin', wardA);
const pending = await makeMember('Pending Person', wardA, 'pending');
const outsider = await makeMember('Lagos Member', lagos);
const plain = await makeMember('Plain Member', wardA);

// Chinedu is made National Coordinator from the command line (as scripts/appoint-leader.mjs does).
await sql`insert into leaders (member_id, level, place_key) values (${chinedu.id}, 'national', 'NG')`;

test('profile carries the leader seat; plain members have none', async () => {
  const a = await json(await me(call(chinedu)));
  assert.equal(a.body.leader.title, 'National Coordinator');
  assert.equal(a.body.leader.role, 'coordinator');
  assert.deepEqual(a.body.leader.appoints, ['national', 'state', 'lga', 'ward', 'pu']);
  assert.deepEqual(a.body.leader.seats[0], { level: 'national', roles: ['secretary', 'finance'] });
  assert.ok(a.body.leader.can.includes('appoint'));
  const b = await json(await me(call(plain)));
  assert.equal(b.body.leader, null);
  const c = await json(await overview(call(plain)));
  assert.equal(c.status, 403);
});

test('the chain of appointments: each Coordinator appoints anyone below them, inside their area', async () => {
  // The National Coordinator can't make a second National Coordinator.
  let r = await json(await appoint(call(chinedu, { method: 'POST', body: { memberId: lanre.id, level: 'national' } })));
  assert.equal(r.status, 403);
  // State seat: appointee must live in that state.
  r = await json(await appoint(call(chinedu, { method: 'POST', body: { memberId: outsider.id, level: 'state', state: 'Ekiti' } })));
  assert.equal(r.status, 422);
  r = await json(await appoint(call(chinedu, { method: 'POST', body: { memberId: sola.id, level: 'state', state: 'Ekiti' } })));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  // One holder per state seat.
  r = await json(await appoint(call(chinedu, { method: 'POST', body: { memberId: wale.id, level: 'state', state: 'Ekiti' } })));
  assert.equal(r.status, 409);

  // State coordinator appoints an LGA coordinator in their own state, never in another.
  r = await json(await appoint(call(sola, { method: 'POST', body: { memberId: outsider.id, level: 'lga', state: 'Lagos', lga: 'Ikeja' } })));
  assert.equal(r.status, 403);
  r = await json(await appoint(call(sola, { method: 'POST', body: { memberId: lanre.id, level: 'lga', state: 'Ekiti', lga: 'Ado Ekiti' } })));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  // A State Coordinator may fill a ward seat in their state too (here refused only because the member isn't verified).
  r = await json(await appoint(call(sola, { method: 'POST', body: { memberId: pending.id, level: 'ward', state: 'Ekiti', lga: 'Ado Ekiti', wardCode: 'EKI-001-01' } })));
  assert.equal(r.status, 422);
  // A State Coordinator can't make another State Coordinator.
  r = await json(await appoint(call(sola, { method: 'POST', body: { memberId: wale.id, level: 'state', state: 'Ekiti' } })));
  assert.equal(r.status, 403);

  // LGA coordinator appoints a Ward Coordinator; pending members can't be appointed.
  r = await json(await appoint(call(lanre, { method: 'POST', body: { memberId: pending.id, level: 'ward', state: 'Ekiti', lga: 'Ado Ekiti', wardCode: 'EKI-001-01' } })));
  assert.equal(r.status, 422);
  const cands = await json(await candidates(call(lanre, { url: 'http://localhost/x?level=ward&state=Ekiti&lga=Ado%20Ekiti&wardCode=EKI-001-01' })));
  assert.deepEqual(cands.body.candidates.map((c) => c.name).sort(), ['Plain Member', 'Wale Idofin']);
  r = await json(await appoint(call(lanre, { method: 'POST', body: { memberId: wale.id, level: 'ward', state: 'Ekiti', lga: 'Ado Ekiti', wardCode: 'EKI-001-01' } })));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const w = await json(await me(call(wale)));
  assert.equal(w.body.leader.title, 'Ward Coordinator');
  assert.equal(w.body.communities.find((c) => c.level === 'lga').coordinator.name, 'Lanre Ado');
});

test('jurisdiction: a Ward Coordinator sees only their ward; chapters never go above a seat', async () => {
  const mine = await json(await roster(call(wale)));
  assert.ok(mine.body.members.every((m) => m.place.wardCode === 'EKI-001-01'));
  assert.equal(mine.body.total, 3);
  const theirs = await json(await oneMember(call(wale), ctx(lanre.id)));
  assert.equal(theirs.status, 404);
  const state = await json(await roster(call(sola, { url: 'http://localhost/x?view=pending' })));
  assert.deepEqual(state.body.members.map((m) => m.name), ['Pending Person']);

  const top = await json(await chapters(call(wale, { url: 'http://localhost/x?state=Lagos' })));
  assert.equal(top.status, 200);
  assert.equal(top.body.childLevel, 'pu', 'a Ward Coordinator is pinned to their own ward');
  const lgas = await json(await chapters(call(sola)));
  assert.equal(lgas.body.childLevel, 'lga');
  const ado = lgas.body.seats.find((s) => s.place.lga === 'Ado Ekiti');
  assert.equal(ado.holder.name, 'Lanre Ado');
  assert.equal(ado.canRemove, true);
  assert.equal(lgas.body.seats.find((s) => s.place.lga === 'Efon').canAppoint, true);
  const nation = await json(await chapters(call(chinedu)));
  assert.equal(nation.body.seats.length, 37);
  assert.equal(nation.body.seats.find((s) => s.key === 'Ekiti').holder.name, 'Sola Ekiti');
});

test('verification, export, and moving while holding a seat', async () => {
  const v = await json(await review(call(wale, { method: 'POST', body: { action: 'verify' } }), ctx(pending.id)));
  assert.equal(v.body.member.status, 'verified');
  const self = await json(await review(call(wale, { method: 'POST', body: { action: 'verify' } }), ctx(wale.id)));
  assert.equal(self.status, 422);
  const csv = await json(await exportCsv(call(sola)));
  assert.equal(csv.body.rows, 5);
  assert.match(csv.body.filename, /^members-ekiti-state-/);
  const moved = await json(await move(call(wale, { method: 'POST', body: lagos })));
  assert.equal(moved.status, 409);
});

test('field reports reach the area feed; moderation stays inside the area', async () => {
  const d = await json(await dispatch(call(wale, { method: 'POST', body: { body: 'Visited three polling units and registered nine new Valiants.' } })));
  assert.equal(d.status, 201);
  assert.match(d.body.post.dispatch, /^Ward Coordinator/);
  const seen = await json(await feed(call(plain)));
  assert.ok(seen.body.posts.some((p) => p.id === d.body.post.id));
  const notSeen = await json(await feed(call(outsider)));
  assert.ok(!notSeen.body.posts.some((p) => p.id === d.body.post.id));

  const [lagosPost] = await sql`insert into posts (author_id, scope, scope_key, body) values (${outsider.id}, 'state', 'Lagos', 'Hello Lagos') returning id`;
  assert.equal((await moderate(call(sola, { method: 'POST', body: { action: 'hide' } }), ctx(lagosPost.id))).status, 404);
  assert.equal((await moderate(call(chinedu, { method: 'POST', body: { action: 'pin' } }), ctx(lagosPost.id))).status, 200);
  const hid = await json(await moderate(call(sola, { method: 'POST', body: { action: 'hide' } }), ctx(d.body.post.id)));
  assert.equal(hid.body.hidden, true);
  const hidden = await json(await monitor(call(lanre, { url: 'http://localhost/x?filter=hidden' })));
  assert.deepEqual(hidden.body.posts.map((p) => p.id), [d.body.post.id]);
  const dash = await json(await overview(call(lanre)));
  assert.equal(dash.body.stats.total, 4);
  assert.equal(dash.body.stats.leaders, 1);
});

test('treasury shows only the leader level share', async () => {
  await sql`insert into dues_charges (member_id, period, amount_kobo, shares, ward_code, lga_key, state, ledger_ref)
    values (${plain.id}, ${periodOf()}, 200000, '{"ward":100000,"lga":40000,"state":40000,"national":20000}'::jsonb, 'EKI-001-01', 'Ekiti|Ado Ekiti', 'Ekiti', 'dues_t_1')`;
  await sql`insert into treasuries (level, place_key, balance_kobo) values ('ward', 'EKI-001-01', 100000)`;
  const w = await json(await treasury(call(wale)));
  assert.equal(w.body.balance, 1000);
  assert.equal(w.body.statement[0].share, 1000);
  const s = await json(await treasury(call(sola)));
  assert.equal(s.body.statement[0].share, 400);
  const nat = await json(await treasury(call(chinedu)));
  assert.equal(nat.body.statement[0].share, 200);
});

test('meetings invite the leaders below; gatherings invite members; check-in', async () => {
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  const m = await json(await callMeeting(call(sola, { method: 'POST', body: { kind: 'meeting', title: 'Ekiti leaders briefing', startsAt: soon, minutes: 60, mode: 'online', link: 'https://meet.example.com/abc' } })));
  assert.equal(m.status, 201, JSON.stringify(m.body));
  const forWale = await json(await leadMeetings(call(wale)));
  assert.ok(forWale.body.meetings.some((x) => x.id === m.body.meeting.id));
  const forPlain = await json(await myMeetings(call(plain)));
  assert.ok(!forPlain.body.meetings.some((x) => x.id === m.body.meeting.id), 'a leaders meeting is not for every member');

  const g = await json(await callMeeting(call(wale, { method: 'POST', body: { kind: 'gathering', title: 'Ward rally', startsAt: soon, minutes: 120, mode: 'physical', location: 'Town hall' } })));
  assert.equal(g.status, 201);
  const list = await json(await myMeetings(call(plain)));
  assert.ok(list.body.meetings.some((x) => x.id === g.body.meeting.id));
  const ans = await json(await rsvp(call(plain, { method: 'POST', body: { answer: 'yes' } }), ctx(g.body.meeting.id)));
  assert.equal(ans.body.meeting.rsvp, 'yes');
  assert.equal((await rsvp(call(outsider, { method: 'POST', body: { answer: 'yes' } }), ctx(g.body.meeting.id))).status, 404);
  const checked = await json(await runMeeting(call(wale, { method: 'POST', body: { action: 'checkin', reference: plain.reference } }), ctx(g.body.meeting.id)));
  assert.equal(checked.body.meeting.counts.checkedIn, 1);
  const refused = await json(await runMeeting(call(wale, { method: 'POST', body: { action: 'checkin', reference: outsider.reference } }), ctx(g.body.meeting.id)));
  assert.equal(refused.status, 422);
  // The LGA coordinator above can also run the ward's gathering; a plain member can't.
  assert.equal((await runMeeting(call(lanre, { method: 'POST', body: { action: 'cancel' } }), ctx(g.body.meeting.id))).status, 200);
});

test('leader directory, activity log and alerts to the right leaders', async () => {
  const nat = await json(await directory(call(chinedu)));
  assert.deepEqual(nat.body.leaders.map((l) => l.title), ['State Coordinator', 'LGA Coordinator', 'Ward Coordinator']);
  assert.equal(nat.body.leaders[0].canRemove, true);
  const lga = await json(await directory(call(lanre)));
  assert.deepEqual(lga.body.leaders.map((l) => l.name), ['Wale Idofin']);
  assert.equal(lga.body.leaders[0].members, 3);

  const log = await json(await activity(call(sola)));
  const lines = log.body.items.map((i) => `${i.actor} ${i.text}`);
  assert.ok(lines.includes('Sola Ekiti appointed Lanre Ado as LGA Coordinator'), lines.join(' | '));
  assert.ok(lines.includes('Lanre Ado appointed Wale Idofin as Ward Coordinator'));
  assert.ok(!lines.some((l) => l.startsWith('Chinedu')), 'a State Coordinator does not see national actions');

  // A report about a ward member alerts its Ward Coordinator and LGA Coordinator, not the State Coordinator.
  const before = await sql`select member_id from notifications where type = 'lead'`;
  assert.equal((await reportMember(call(outsider, { method: 'POST', body: { reason: 'spam' } }), ctx(plain.id))).status, 201);
  const after_ = await sql`select member_id from notifications where type = 'lead'`;
  const told = after_.slice(before.length).map((r) => String(r.member_id)).sort();
  assert.deepEqual(told, [String(lanre.id), String(wale.id)].sort());
});

test('video meetings: join, transcript, attendance report, reschedule, recording needs storage', async () => {
  process.env.LIVEKIT_URL = 'ws://127.0.0.1:9'; process.env.LIVEKIT_API_KEY = 'key'; process.env.LIVEKIT_API_SECRET = 'secret-secret-secret-secret-secret';
  const soon = new Date(Date.now() + 10 * 60_000).toISOString();
  const made = await json(await callMeeting(call(sola, { method: 'POST', body: { kind: 'meeting', title: 'Ekiti video briefing', startsAt: soon, minutes: 45, mode: 'room' } })));
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.meeting.id;
  assert.equal(made.body.meeting.room.open, true);
  assert.equal(made.body.meeting.location, 'Valiant video meeting');

  // A plain member isn't invited to a leaders' meeting; the Ward Coordinator is.
  assert.equal((await room(call(plain, { method: 'POST', body: { action: 'join' } }), ctx(id))).status, 404);
  const joined = await json(await room(call(wale, { method: 'POST', body: { action: 'join' } }), ctx(id)));
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.ok(joined.body.token && joined.body.host === false);
  const hostJoin = await json(await room(call(sola, { method: 'POST', body: { action: 'join' } }), ctx(id)));
  assert.equal(hostJoin.body.host, true);

  assert.equal((await json(await addTranscript(call(plain, { method: 'POST', body: { lines: [{ id: 'x', text: 'hi', at: Date.now() }] } }), ctx(id)))).status, 403);
  const line = { id: 'l1', text: 'We registered forty members this week.', at: Date.now() };
  assert.equal((await json(await addTranscript(call(wale, { method: 'POST', body: { lines: [line, line] } }), ctx(id)))).body.saved, 1);
  assert.equal((await json(await addTranscript(call(wale, { method: 'POST', body: { lines: [line] } }), ctx(id)))).body.saved, 0, 'a resent line is kept once');

  await sql`update meeting_rsvps set joined_at = now() - interval '20 minutes' where meeting_id = ${id} and member_id = ${wale.id}`;
  assert.equal((await room(call(wale, { method: 'POST', body: { action: 'leave' } }), ctx(id))).status, 200);

  const rec = await json(await runMeeting(call(sola, { method: 'POST', body: { action: 'record-start' } }), ctx(id)));
  assert.equal(rec.status, 503);
  assert.equal(rec.body.code, 'recording_off');

  const rep = await json(await report(call(sola), ctx(id)));
  assert.equal(rep.status, 200);
  assert.equal(rep.body.summary.joinedOnline, 2);
  assert.equal(rep.body.transcript[0].speaker, 'Wale Idofin');
  const w = rep.body.people.find((p) => p.name === 'Wale Idofin');
  assert.equal(w.minutes, 20);
  assert.ok(w.phone, 'the host sees contacts');
  const attendeeView = await json(await report(call(wale), ctx(id)));
  assert.equal(attendeeView.status, 200);
  assert.ok(attendeeView.body.people.every((p) => p.phone === null), 'attendees do not see contacts');
  assert.equal((await report(call(lanre), ctx(id))).status, 403, 'invited but never attended');

  const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
  const moved = await json(await editMeeting(call(sola, { method: 'PATCH', body: { title: 'Ekiti video briefing', startsAt: later, minutes: 60, mode: 'room' } }), ctx(id)));
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.meeting.room.open, false);
  const [told] = await sql`select body from notifications where member_id = ${wale.id} and body like 'Changed:%'`;
  assert.ok(told, 'the invited leaders are told about the new time');
  assert.equal((await editMeeting(call(wale, { method: 'PATCH', body: { title: 'x', startsAt: later, minutes: 60, mode: 'room' } }), ctx(id))).status, 403);
});

test('compare areas and recruitment rankings', async () => {
  await sql`update members set data = data || ${JSON.stringify({ referredBy: lanre.reference })}::jsonb where id in (${plain.id}, ${pending.id})`;
  await sql`insert into treasuries (level, place_key, balance_kobo) values ('state', 'Ekiti', 250000) on conflict (level, place_key) do update set balance_kobo = 250000`;
  const nat = await json(await areas(call(chinedu)));
  assert.equal(nat.body.level, 'state');
  assert.equal(nat.body.areas.length, 37);
  const ekiti = nat.body.areas.find((a) => a.key === 'Ekiti');
  assert.equal(ekiti.balance, 2500);
  assert.equal(ekiti.recruits, 2);
  assert.equal(ekiti.duesMonth, 400, 'the state share (20%) of the dues paid this month');
  assert.equal(ekiti.leader.name, 'Sola Ekiti');
  const lgas = await json(await areas(call(sola)));
  assert.equal(lgas.body.level, 'lga');
  assert.equal(lgas.body.areas.find((a) => a.place.lga === 'Ado Ekiti').members, 4);
  assert.equal((await areas(call(sola, { url: 'http://localhost/x?state=Lagos' }))).status, 200, 'a State Coordinator is pinned to their own state');
  const pinned = await json(await areas(call(sola, { url: 'http://localhost/x?state=Lagos' })));
  assert.equal(pinned.body.crumbs[1].label, 'Ekiti State');
  const board = await json(await leaderboard(call(chinedu, { url: 'http://localhost/x?period=month' })));
  assert.equal(board.body.period, 'month');
  assert.equal(board.body.leaders[0].name, 'Lanre Ado');
  assert.equal(board.body.leaders[0].recruited, 2);
});

test('removal: only from above, or stepping down', async () => {
  const [waleSeat] = await sql`select id from leaders where member_id = ${wale.id} and ended_at is null`;
  const [lanreSeat] = await sql`select id from leaders where member_id = ${lanre.id} and ended_at is null`;
  assert.equal((await endSeat(call(wale, { method: 'DELETE', body: {} }), ctx(lanreSeat.id))).status, 403);
  assert.equal((await endSeat(call(sola, { method: 'DELETE', body: { reason: 'Rotation' } }), ctx(waleSeat.id))).status, 200);
  assert.equal((await overview(call(wale))).status, 403);
  assert.equal((await endSeat(call(lanre, { method: 'DELETE', body: {} }), ctx(lanreSeat.id))).status, 200);
  const [{ n: active }] = await sql`select count(*)::int as n from leaders where ended_at is null`;
  assert.equal(active, 2);
});

test('the secretariat appoints national leaders from the website, with the same rules', async () => {
  const admin = { id: null };
  assert.match((await staffAppoint(admin, { who: outsider.phone, level: 'state', state: 'Ekiti' })).error, /lives in Lagos/);
  assert.match((await staffAppoint(admin, { who: '08099999999', level: 'national' })).error, /No member/);
  const r = await staffAppoint(admin, { who: outsider.reference, level: 'super' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const list = await listLeadership();
  const seat = list.seats.find((s) => s.reference === outsider.reference);
  assert.equal(seat.title, 'Super Admin');
  assert.equal((await staffEnd(admin, seat.id)).ok, true);
  assert.equal((await staffEnd(admin, seat.id)).error, 'That appointment has already ended.');
});
