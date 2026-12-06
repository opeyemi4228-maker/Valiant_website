import "server-only";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";

export function operationReference(request, memberId, kind) {
  const key = request.headers.get("idempotency-key");
  if (!key || !/^[A-Za-z0-9_-]{16,128}$/.test(key)) return null;
  return `${kind}_${memberId}_${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

export async function operation(reference, memberId) {
  const [row] = await db()`select * from wallet_ledger where reference = ${reference} and member_id = ${memberId}`;
  return row ?? null;
}
