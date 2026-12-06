import { test } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, temporaryPassword, verifyPassword } from "../lib/admin/password.mjs";

test("temporary passwords are four groups of four from the readable alphabet", () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const p = temporaryPassword();
    assert.match(p, /^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){3}$/);
    seen.add(p);
  }
  assert.equal(seen.size, 200);
});

test("every alphabet character turns up in temporary passwords", () => {
  const counts = new Map();
  for (let i = 0; i < 2000; i++) for (const c of temporaryPassword().replace(/-/g, "")) counts.set(c, (counts.get(c) ?? 0) + 1);
  assert.equal(counts.size, 31);
});

test("a stored hash with the wrong length never verifies", async () => {
  const stored = await hashPassword("correct horse battery");
  assert.equal(await verifyPassword("correct horse battery", stored), true);
  const parts = stored.split("$");
  const short = [...parts.slice(0, 5), parts[5].slice(0, 10)].join("$");
  assert.equal(await verifyPassword("correct horse battery", short), false);
  const empty = [...parts.slice(0, 5), ""].join("$");
  assert.equal(await verifyPassword("correct horse battery", empty), false);
  assert.equal(await verifyPassword("wrong", stored), false);
});
