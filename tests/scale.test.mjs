import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { db } from './database.mjs';
import { refreshPlaceStats, placeCounts } from '../lib/place-stats.js';
import { communitiesFor } from '../lib/mobile-api.js';
import { GET as chatList } from '../app/api/mobile/v1/chats/route.js';
import { GET as openChat } from '../app/api/mobile/v1/chats/[id]/route.js';
import { GET as incoming } from '../app/api/mobile/v1/calls/incoming/route.js';
import { GET as callStatus } from '../app/api/mobile/v1/calls/[id]/route.js';
import { GET as config } from '../app/api/mobile/v1/config/route.js';

const sql = db();
const place = { state: 'Oyo', lga: 'Ibadan North', ward: 'Agodi', wardCode: 'OYO-01-01', pollingUnit: 'PU 1', pollingUnitCode: 'OYO-01-01-001' };
const join = async (n, extra = {}) => {
  const [m] = await sql`insert into members(reference,phone,status,data) values (${'VM-SCALE-' + n},${'+23481000000' + String(n).padStart(2, '0')},'verified',${JSON.stringify({ name: 'Member ' + n, ...place, ...extra })}::jsonb) returning *`;
  return m;
};
const token = (n) => String(n).repeat(40).slice(0, 40);
const signIn = async (m, n) => sql`insert into member_sessions(token_hash,member_id,expires_at) values (${createHash('sha256').update(token(n)).digest('hex')},${m.id},now()+interval '1 day')`;
const req = (n, path = '/api/test') => new Request('http://localhost' + path, { headers: { authorization: `Bearer ${token(n)}` } });
const ctx = (id) => ({ params: Promise.resolve({ id: String(id) }) });

const a = await join(1);
const b = await join(2);
await join(3, { state: 'Lagos', lga: 'Ikeja', wardCode: 'LAG-01-01', pollingUnitCode: 'LAG-01-01-001' });
await signIn(a, 1);
await signIn(b, 2);

test('place counts come from the stats the cron keeps, not a live count of members', async () => {
  assert.ok((await refreshPlaceStats()) >= 9);
  const counts = await placeCounts([['nation', ''], ['state', 'Oyo'], ['lga', 'Oyo|Ibadan North'], ['ward', 'OYO-01-01'], ['pu', 'OYO-01-01-001']]);
  assert.equal(counts['nation|'].members, 3);
  assert.equal(counts['state|Oyo'].members, 2);
  assert.equal(counts['lga|Oyo|Ibadan North'].members, 2);
  assert.equal(counts['pu|OYO-01-01-001'].new_week, 2);
  // A member who joins between runs shows up at the next run: requests never count the table.
  await join(4);
  const { communities, nation } = await communitiesFor(a);
  assert.equal(nation, 3);
  assert.equal(communities.find((c) => c.level === 'state').members, 2);
  await refreshPlaceStats();
  assert.equal((await communitiesFor(a)).nation, 4);
});

test('a place the cron has not seen yet is counted live, and empty places are dropped', async () => {
  const fresh = await join(5, { state: 'Kano', lga: 'Fagge', wardCode: 'KAN-01', pollingUnitCode: 'KAN-01-001' });
  const { communities } = await communitiesFor(fresh);
  assert.equal(communities.find((c) => c.level === 'pu').members, 1);
  await sql`delete from members where id = ${fresh.id}`;
  await refreshPlaceStats();
  assert.equal((await sql`select count(*)::int as n from place_stats where key like 'KAN%'`)[0].n, 0);
});

test('an idle chat poll writes nothing; a new message is marked delivered and read once', async () => {
  assert.equal((await chatList(req(1))).status, 200);
  const [thread] = await sql`select t.id from chat_threads t where t.level = 'ward' and t.place_key = 'OYO-01-01'`;
  assert.ok(thread, 'joining the community chats still happens on the first poll');
  const mine = async () => (await sql`select xmin::text as v, delivered_at, last_read_at from chat_members where thread_id = ${thread.id} and member_id = ${a.id}`)[0];
  const before = await mine();
  await chatList(req(1));
  await openChat(req(1, `/api/mobile/v1/chats/${thread.id}`), ctx(thread.id));
  assert.equal((await mine()).v, before.v, 'no row version was written by idle polls');

  await sql`insert into chat_messages(thread_id,sender_id,body) values (${thread.id},${b.id},'hello')`;
  await sql`update chat_threads set last_message_at = now() where id = ${thread.id}`;
  const list = await (await chatList(req(1))).json();
  assert.equal(list.communities.find((c) => c.id === String(thread.id)).unread, 1);
  assert.notEqual((await mine()).v, before.v);
  await openChat(req(1, `/api/mobile/v1/chats/${thread.id}`), ctx(thread.id));
  const read = await mine();
  assert.ok(read.last_read_at > before.last_read_at);
  await openChat(req(1, `/api/mobile/v1/chats/${thread.id}`), ctx(thread.id));
  assert.equal((await mine()).v, read.v);
});

test('unread counts stop at 100 in a busy community chat', async () => {
  const [thread] = await sql`select id from chat_threads where level = 'state' and place_key = 'Oyo'`;
  await sql`insert into chat_messages(thread_id,sender_id,body) select ${thread.id},${b.id},'busy' from generate_series(1,130)`;
  const list = await (await chatList(req(1))).json();
  assert.equal(list.communities.find((c) => c.id === String(thread.id)).unread, 100);
});

test('a call that rang out is not offered, and its caller learns it was missed', async () => {
  const [direct] = await sql`insert into chat_threads(kind) values ('direct') returning id`;
  await sql`insert into chat_members(thread_id,member_id) values (${direct.id},${a.id}),(${direct.id},${b.id})`;
  const [call] = await sql`insert into calls(thread_id,kind,started_by,status,created_at) values (${direct.id},'direct',${b.id},'ringing',now() - interval '2 minutes') returning id`;
  assert.equal((await (await incoming(req(1))).json()).call, null);
  const status = await (await callStatus(req(2), ctx(call.id))).json();
  assert.equal(status.call.status, 'missed');
});

test('config lets the server stretch every poll and is cached by the CDN', async () => {
  process.env.POLL_SCALE = '3';
  const res = config();
  assert.equal((await res.json()).polling.scale, 3);
  assert.match(res.headers.get('cache-control'), /s-maxage=300/);
  process.env.POLL_SCALE = '1000';
  assert.equal((await config().json()).polling.scale, 10);
  delete process.env.POLL_SCALE;
});

test('counts are taken live when the stats cron has stopped running', async () => {
  await refreshPlaceStats();
  const before = (await communitiesFor(a)).nation;
  await join(6);
  assert.equal((await communitiesFor(a)).nation, before, 'fresh stats are used');
  await sql`update place_stats set updated_at = now() - interval '2 hours' where level = 'run'`;
  assert.equal((await communitiesFor(a)).nation, before + 1, 'stale stats fall back to a live count');
});
