import { endSession } from "@/lib/member-auth";
import { reply } from "@/lib/mobile-api";
import { readJson, text } from "@/lib/submissions";

/** POST { device? }: ends this device's session and its notifications. Always succeeds, so a stale token can sign out too. */
export async function POST(request) {
  try {
    const body = await readJson(request).catch(() => null);
    await endSession(request, text(body?.device, 120) || null);
  } catch (error) {
    console.error("[mobile] sign out:", error.message);
  }
  return reply({ ok: true });
}
