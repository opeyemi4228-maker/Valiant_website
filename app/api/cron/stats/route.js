import { cronAuthorized } from "@/lib/cron";
import { sweep } from "@/lib/calls";
import { refreshPlaceStats } from "@/lib/place-stats";

/**
 * Housekeeping that keeps busy requests cheap. Vercel Cron calls this every
 * 5 minutes (vercel.json): it recounts how many Valiants live in each place
 * (one pass over members, read by /me and community chats) and settles calls
 * that rang out or were left open.
 */
export async function GET(request) {
  if (!cronAuthorized(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const started = Date.now();
  const [places] = await Promise.all([refreshPlaceStats(), sweep()]);
  return Response.json({ places, ms: Date.now() - started });
}
