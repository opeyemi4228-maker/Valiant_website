import { endSession } from "@/lib/member-auth";
import { reply } from "@/lib/mobile-api";

/** Ends this device's session. Always succeeds, so a stale token can sign out too. */
export async function POST(request) {
  try {
    await endSession(request);
  } catch (error) {
    console.error("[mobile] sign out:", error.message);
  }
  return reply({ ok: true });
}
