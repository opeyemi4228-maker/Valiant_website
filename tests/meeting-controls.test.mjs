import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { RoomServiceClient, TrackSource } from "livekit-server-sdk";
import { db, pg } from "./database.mjs";
import { joinPass } from "../lib/calls.js";
import { POST as control } from "../app/api/mobile/v1/lead/meetings/[id]/route.js";
import { POST as room } from "../app/api/mobile/v1/meetings/[id]/room/route.js";

process.env.LIVEKIT_URL = "ws://127.0.0.1:9";
process.env.LIVEKIT_API_KEY = "key";
process.env.LIVEKIT_API_SECRET = "secret-secret-secret-secret-secret";
const sql = db();
after(() => pg.close());

// LiveKit's server API, recorded instead of called.
const calls = [];
let people = [];
Object.assign(RoomServiceClient.prototype, {
  async createRoom() { return {}; },
  async getParticipant(_r, id) { return people.find((p) => p.identity === id); },
  async listParticipants() { return people; },
  async mutePublishedTrack(...a) { calls.push(["mute", ...a]); },
  async removeParticipant(...a) { calls.push(["remove", ...a]); },
  async deleteRoom(...a) { calls.push(["delete", ...a]); },
});

const place = { state: "Ekiti", lga: "Ado Ekiti", ward: "Ward A", wardCode: "EKI-001-01" };
let n = 0;
async function leader(level) {
  n += 1;
  const [m] = await sql`insert into members (reference, phone, status, data) values (${`VM-MC-${n}`}, ${`+23480200000${n}0`}, 'verified', ${JSON.stringify({ name: `Leader ${n}`, ...place })}::jsonb) returning *`;
  const token = `mc${n}`.padEnd(40, "x");
  await sql`insert into member_sessions (token_hash, member_id, expires_at) values (${createHash("sha256").update(token).digest("hex")}, ${m.id}, now() + interval '1 day')`;
  const lga = level === "state" ? null : place.lga;
  const key = { state: place.state, lga: `${place.state}|${place.lga}`, ward: place.wardCode }[level];
  await sql`insert into leaders (member_id, level, state, lga, ward, ward_code, place_key)
    values (${m.id}, ${level}, ${place.state}, ${lga}, ${level === "ward" ? place.ward : null}, ${level === "ward" ? place.wardCode : null}, ${key})`;
  return { ...m, token };
}
const req = (who, body) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${who.token}` }, body: JSON.stringify(body) });
const state = await leader("state");
const lga = await leader("lga");
const ward = await leader("ward");
const [meeting] = await sql`insert into meetings (created_by, level, kind, title, details, starts_at, minutes, mode, location, state, place_key)
  values (${state.id}, 'state', 'meeting', 'Briefing', '', now(), 60, 'room', 'Valiant video meeting', 'Ekiti', 'Ekiti') returning *`.catch(
  () => sql`insert into meetings (created_by, level, kind, title, details, starts_at, minutes, mode, location, state)
    values (${state.id}, 'state', 'meeting', 'Briefing', '', now(), 60, 'room', 'Valiant video meeting', 'Ekiti') returning *`
);
const ctx = { params: Promise.resolve({ id: String(meeting.id) }) };
const claims = (token) => JSON.parse(Buffer.from(token.split(".")[1], "base64url"));
const join = (who) => room(req(who, { action: "join" }), ctx);

test("passes carry no host powers, and calls allow the data captions need", async () => {
  const host = await (await join(state)).json();
  assert.equal(host.host, true);
  assert.ok(!claims(host.token).video.roomAdmin);
  assert.equal(claims(host.token).video.room, `meeting-${meeting.id}`);
  const c = claims((await joinPass({ id: "abc" }, state)).token);
  assert.equal(c.video.canPublishData, true);
  assert.ok(!c.video.roomAdmin);
});

test("only whoever runs the meeting controls the room", async () => {
  assert.equal((await join(lga)).status, 200);
  assert.equal((await join(ward)).status, 200);
  for (const action of ["mute-all", "end-room"]) assert.equal((await control(req(ward, { action }), ctx)).status, 403);
  assert.equal((await control(req(ward, { action: "remove", memberId: String(lga.id) }), ctx)).status, 403);
  assert.equal(calls.length, 0);
});

test("mute and mute-all only touch live microphones, never the host's", async () => {
  const mic = (id, muted = false) => ({ identity: String(id), tracks: [{ sid: `m${id}`, source: TrackSource.MICROPHONE, muted }, { sid: `c${id}`, source: TrackSource.CAMERA, muted: false }] });
  people = [mic(state.id), mic(lga.id), mic(ward.id, true)];
  assert.equal((await control(req(state, { action: "mute-all" }), ctx)).status, 200);
  assert.deepEqual(calls.splice(0).map((c) => c[3]), [`m${lga.id}`]);
  assert.equal((await control(req(state, { action: "mute", memberId: String(lga.id) }), ctx)).status, 200);
  assert.deepEqual(calls.splice(0).map((c) => c[3]), [`m${lga.id}`]);
});

test("a removed person stays out until let back in; the caller can't be removed", async () => {
  assert.equal((await control(req(state, { action: "remove", memberId: String(state.id) }), ctx)).status, 422);
  const gone = await (await control(req(state, { action: "remove", memberId: String(ward.id) }), ctx)).json();
  assert.equal(gone.people.find((p) => p.id === String(ward.id)).removed, true);
  assert.equal(calls.splice(0)[0][0], "remove");
  const back = await join(ward);
  assert.equal(back.status, 403);
  assert.equal((await back.json()).code, "removed");
  assert.equal((await control(req(state, { action: "readmit", memberId: String(ward.id) }), ctx)).status, 200);
  assert.equal((await join(ward)).status, 200);
});

test("ending closes the room and everyone's attendance", async () => {
  assert.equal((await control(req(state, { action: "end-room" }), ctx)).status, 200);
  assert.equal(calls.splice(0)[0][0], "delete");
  const [{ open }] = await sql`select count(*)::int as open from meeting_rsvps where meeting_id = ${meeting.id} and joined_at is not null and left_at is null`;
  assert.equal(open, 0);
});
