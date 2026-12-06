/**
 * Admin passwords, hashed with scrypt from Node's own crypto. Shared by the
 * app and scripts/create-admin.mjs, which is why it's plain .mjs with no
 * imports from the app.
 *
 * Stored as scrypt$N$r$p$salt$hash (base64url), so the cost can be raised
 * later without breaking existing hashes.
 */

import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb);
const N = 2 ** 15;
const R = 8;
const P = 1;
const KEYLEN = 64;
const MAXMEM = 128 * N * R * 2;

export const MIN_PASSWORD_LENGTH = 10;
/** Long enough for any passphrase, short enough that nobody can make us hash megabytes. */
export const MAX_PASSWORD_LENGTH = 200;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return ["scrypt", N, R, P, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

export async function verifyPassword(password, stored) {
  const [scheme, n, r, p, salt, hash] = String(stored).split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  // Refuse cost parameters no hash of ours would have, rather than spend minutes on one.
  if (!(Number(n) >= 2 ** 10 && Number(n) <= 2 ** 20 && Number(r) >= 1 && Number(r) <= 32 && Number(p) >= 1 && Number(p) <= 16)) return false;
  const expected = Buffer.from(hash, "base64url");
  if (expected.length !== KEYLEN) return false;
  const actual = await scrypt(password, Buffer.from(salt, "base64url"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 128 * Number(n) * Number(r) * 2,
  });
  return timingSafeEqual(actual, expected);
}

/** A temporary password that's easy to read aloud: four groups of four, no look-alike characters. */
export function temporaryPassword() {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  // Rejection sampling: bytes past the last whole multiple of the alphabet are
  // skipped, so every character is equally likely.
  const ceiling = 256 - (256 % alphabet.length);
  const chars = [];
  while (chars.length < 16) {
    for (const b of randomBytes(32)) {
      if (b < ceiling && chars.length < 16) chars.push(alphabet[b % alphabet.length]);
    }
  }
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join("")).join("-");
}
