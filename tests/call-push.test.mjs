import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createVerify, generateKeyPairSync } from 'node:crypto';
import { pg, db } from './database.mjs';
import { queued } from './server-stubs.mjs';
import { POST as startCall } from '../app/api/mobile/v1/calls/route.js';
import { POST as actOnCall } from '../app/api/mobile/v1/calls/[id]/route.js';
import { POST as declineClosed } from '../app/api/mobile/v1/calls/[id]/decline/route.js';
import { POST as saveDevice } from '../app/api/mobile/v1/devices/route.js';
import { POST as signOut } from '../app/api/mobile/v1/auth/signout/route.js';
import { POST as setPassword } from '../app/api/mobile/v1/me/password/route.js';
import { declineKey, firebaseAccount } from '../lib/call-push.js';

const sql = db();
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const account = { type: 'service_account', project_id: 'valiant-test', client_email: 'push@valiant-test.iam.gserviceaccount.com', private_key: pem };
process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify(account);
process.env.LIVEKIT_URL = 'wss://livekit.test';
process.env.LIVEKIT_API_KEY = 'key';
process.env.LIVEKIT_API_SECRET = 'secret-secret-secret-secret-secret';

const realFetch = globalThis.fetch;
let pushes = [];
let dead = new Set();
globalThis.fetch = async (url, init) => {
  const where = String(url?.url ?? url);
  if (where.startsWith('https://oauth2.googleapis.com/')) {
    const [h, p, s] = new URLSearchParams(String(init.body)).get('assertion').split('.');
    assert.ok(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s, 'base64url'), 'the JWT is signed with the account key');
    return Response.json({ access_token: 'google-token', expires_in: 3600 });
  }
  if (where === 'https://fcm.googleapis.com/v1/projects/valiant-test/messages:send') {
    assert.equal(init.headers.Authorization, 'Bearer google-token');
    const { message } = JSON.parse(init.body);
    if (dead.has(message.token)) return Response.json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 });
    pushes.push(message);
    return Response.json({ name: 'ok' });
  }
  throw new Error(`No network in tests: ${where}`);
};
after(async () => {
  globalThis.fetch = realFetch;
  await pg.close();
});
beforeEach(() => {
  pushes = [];
  dead = new Set();
  queued.length = 0;
});
async function background() {
  while (queued.length) await queued.shift()();
}
const event = (m) => JSON.parse(m.data[m.data.messageType]);

async function makeMember(ref, phone, name) {
  const [m] = await sql`insert into members(reference, phone, status, data) values (${ref}, ${phone}, 'verified', ${JSON.stringify({ name })}::jsonb) returning *`;
  return { ...m, token: await session(m.id, ref) };
}
async function session(id, label) {
  const token = (label.replace(/\W/g, '') + 'x'.repeat(40)).slice(0, 40);
  await sql`insert into member_sessions(token_hash, member_id, expires_at) values (${createHash('sha256').update(token).digest('hex')}, ${id}, now() + interval '1 day')`;
  return token;
}
const req = (who, body, headers = {}) =>
  new Request('https://api.test/api/x', { method: 'POST', headers: { 'content-type': 'application/json', ...(who && { authorization: `Bearer ${who.token}` }), ...headers }, body: JSON.stringify(body) });
const ctx = (id) => ({ params: Promise.resolve({ id }) });

const ada = await makeMember('CP-ADA', '+2348020000001', 'Ada Obi');
const bayo = await makeMember('CP-BAYO', '+2348020000002', 'Bayo Ade');
const [thread] = await sql`insert into chat_threads (kind, pair_key) values ('direct', ${`${ada.id}:${bayo.id}`}) returning *`;
for (const m of [ada, bayo]) {
  await sql`insert into chat_members (thread_id, member_id) values (${thread.id}, ${m.id})`;
  for (let i = 0; i < 3; i++) await sql`insert into chat_messages (thread_id, sender_id, body) values (${thread.id}, ${m.id}, 'hello')`;
}
const phone = (n) => `fcm-token-${n}:${'a'.repeat(30)}`;
// Exactly what the app sends, including the type name the app used to send.
assert.equal((await saveDevice(req(bayo, { platform: 'android', device: 'b1', voipToken: phone(1), voipType: 'FCM' }))).status, 200);
assert.equal((await saveDevice(req(bayo, { platform: 'android', device: 'b2', voipToken: phone(2) }))).status, 200);
assert.equal((await saveDevice(req(ada, { platform: 'android', device: 'a1', voipToken: phone(3) }))).status, 200);

async function ring(video = false) {
  const res = await startCall(req(ada, { threadId: String(thread.id), video }));
  assert.equal(res.status, 201);
  return (await res.json()).call;
}
const status = async (id) => (await sql`select status from calls where id = ${id}`)[0].status;

test('a call rings every phone of the member being called, in the shape the app reads', async () => {
  const call = await ring(true);
  await background();
  assert.deepEqual(pushes.map((p) => p.token).sort(), [phone(1), phone(2)]);
  const [p] = pushes;
  assert.equal(p.notification, undefined); // a notification would be shown instead of ringing
  assert.equal(p.android.priority, 'HIGH');
  assert.equal(p.data.messageType, 'incomingCall');
  for (const v of Object.values(p.data)) assert.equal(typeof v, 'string');
  const e = event(p);
  assert.equal(e.eventId, call.id);
  assert.equal(e.serverCallId, call.id);
  assert.equal(e.hasVideo, true);
  assert.deepEqual(e.caller, { id: String(ada.id), displayName: 'Ada Obi' });
  assert.equal(e.metadata.threadId, String(thread.id));
  assert.equal(e.metadata.declineUrl, `https://api.test/api/mobile/v1/calls/${call.id}/decline`);
  await actOnCall(req(ada, { action: 'end' }), ctx(call.id));
});

test('hanging up before an answer stops the ringing', async () => {
  const call = await ring();
  await background();
  pushes = [];
  await actOnCall(req(ada, { action: 'end' }), ctx(call.id));
  await background();
  assert.equal(pushes.length, 2);
  assert.equal(pushes[0].data.messageType, 'callEnded');
  assert.equal(event(pushes[0]).serverCallId, call.id);
  assert.equal(event(pushes[0]).reason, 'remoteEnded');
  assert.notEqual(event(pushes[0]).eventId, call.id); // a phone ignores an event id it has already seen
});

test('answering stops the other phones, never the one that answered, and hanging up later sends nothing', async () => {
  const call = await ring();
  await background();
  pushes = [];
  assert.equal((await actOnCall(req(bayo, { action: 'answer', device: 'b1' }), ctx(call.id))).status, 200);
  await background();
  assert.deepEqual(pushes.map((p) => [p.token, event(p).reason]), [[phone(2), 'answeredElsewhere']]);
  pushes = [];
  await actOnCall(req(ada, { action: 'end' }), ctx(call.id));
  await background();
  assert.equal(pushes.length, 0);
});

test('an app that does not name its phone never has its own call ended', async () => {
  const call = await ring();
  await background();
  pushes = [];
  await actOnCall(req(bayo, { action: 'answer' }), ctx(call.id));
  await background();
  assert.equal(pushes.length, 0);
  await actOnCall(req(ada, { action: 'end' }), ctx(call.id));
});

test('ringing again ends the old ring before the new one', async () => {
  const first = await ring();
  await background();
  pushes = [];
  const second = await ring();
  await background();
  const to1 = pushes.filter((p) => p.token === phone(1)).map((p) => [p.data.messageType, event(p).serverCallId]);
  const ringAt = to1.findIndex(([type, id]) => type === 'incomingCall' && id === second.id);
  assert.ok(to1.slice(0, ringAt).some(([type, id]) => type === 'callEnded' && id === first.id));
  await actOnCall(req(ada, { action: 'end' }), ctx(second.id));
});

test('a closed app can decline with the key from the push, and only that call', async () => {
  const call = await ring();
  await background();
  const { declineKey: key } = event(pushes[0]).metadata;
  assert.equal(key, declineKey(call.id));
  assert.equal((await declineClosed(req(null, { key: 'f'.repeat(64) }), ctx(call.id))).status, 404);
  assert.equal((await declineClosed(req(null, {}), ctx(call.id))).status, 404);
  assert.equal((await declineClosed(req(null, { key: declineKey('00000000-0000-0000-0000-000000000000') }), ctx(call.id))).status, 404);
  assert.equal(await status(call.id), 'ringing');
  assert.equal((await declineClosed(req(null, { key }), ctx(call.id))).status, 200);
  assert.equal(await status(call.id), 'declined');
});

test('the decline key cannot end a call that was answered', async () => {
  const call = await ring();
  await actOnCall(req(bayo, { action: 'answer', device: 'b1' }), ctx(call.id));
  assert.equal((await declineClosed(req(null, { key: declineKey(call.id) }), ctx(call.id))).status, 200);
  assert.equal(await status(call.id), 'live');
  await actOnCall(req(ada, { action: 'end' }), ctx(call.id));
});

test('a phone that removed the app is forgotten', async () => {
  dead.add(phone(2));
  const call = await ring();
  await background();
  assert.deepEqual(pushes.map((p) => p.token), [phone(1)]);
  const [row] = await sql`select voip_token from member_devices where member_id = ${bayo.id} and device = 'b2'`;
  assert.equal(row.voip_token, null);
  await actOnCall(req(ada, { action: 'end' }), ctx(call.id));
  await saveDevice(req(bayo, { platform: 'android', device: 'b2', voipToken: phone(2) }));
});

test('the same phone under a new name is notified once', async () => {
  await saveDevice(req(bayo, { platform: 'android', device: 'b2-new', voipToken: phone(2) }));
  const rows = await sql`select device from member_devices where voip_token = ${phone(2)}`;
  assert.deepEqual(rows.map((r) => r.device), ['b2-new']);
});

test('signing out on one phone stops that phone only', async () => {
  const other = { token: await session(bayo.id, 'CP-BAYO-2') };
  assert.equal((await signOut(req(other, { device: 'b2-new' }))).status, 200);
  const rows = await sql`select device from member_devices where member_id = ${bayo.id} and voip_token is not null`;
  assert.deepEqual(rows.map((r) => r.device), ['b1']);
});

test('changing the password stops notifications on every other phone', async () => {
  await saveDevice(req(bayo, { platform: 'android', device: 'b3', voipToken: phone(4) }));
  assert.equal((await setPassword(req(bayo, { password: 'courage123', device: 'b1' }))).status, 200);
  const rows = await sql`select device from member_devices where member_id = ${bayo.id}`;
  assert.deepEqual(rows.map((r) => r.device), ['b1']);
});

test('the service account reads as JSON, as base64 and with escaped newlines; nothing is sent without one', async () => {
  const json = JSON.stringify(account);
  assert.equal(firebaseAccount(json).projectId, 'valiant-test');
  assert.equal(firebaseAccount(Buffer.from(json).toString('base64')).key, pem);
  assert.equal(firebaseAccount(JSON.stringify({ ...account, private_key: pem.replace(/\n/g, '\\n') })).key, pem);
  assert.equal(firebaseAccount(''), null);
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  const call = await ring();
  await background();
  assert.equal(pushes.length, 0);
  assert.equal(await status(call.id), 'ringing');
});
