import { timingSafeEqual } from "node:crypto";
import { declineKey } from "@/lib/call-push";
import { finish } from "@/lib/calls";
import { db } from "@/lib/db";
import { fail, reply } from "@/lib/mobile-api";
import { readJson } from "@/lib/submissions";

/**
 * POST /calls/:id/decline { key }: Decline pressed on the phone's own call
 * screen while the app is closed. There is no session then, so the push that
 * rang the phone carries a key that can decline this one call and do nothing
 * else. A call that was already answered is left alone.
 */
export async function POST(request, context) {
  try {
    const { id } = await context.params;
    const body = await readJson(request);
    const key = typeof body?.key === "string" ? body.key : "";
    if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f]{64}$/.test(key)) return fail(404, "This call has ended.");
    if (!timingSafeEqual(Buffer.from(key, "hex"), Buffer.from(declineKey(id.toLowerCase()), "hex"))) return fail(404, "This call has ended.");
    const [c] = await db()`select id from calls where id = ${id} and kind = 'direct' and status = 'ringing'`;
    if (c) await finish(c.id, "declined");
    return reply({ ok: true });
  } catch (error) {
    console.error("[calls] decline failed:", error.message);
    return fail(503, "We couldn't complete that request. Please try again shortly.");
  }
}
