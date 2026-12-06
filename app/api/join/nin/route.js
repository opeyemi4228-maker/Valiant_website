import { lookupForRegistration } from "@/lib/registration";
import { clientIp, readJson } from "@/lib/submissions";

/**
 * Joining the easy way, step one: POST { nin, phone, ninConsent: true } finds
 * the member's details. Step two is POST /api/join with the ticket.
 */
export async function POST(request) {
  const { status, body } = await lookupForRegistration(await readJson(request), { ip: clientIp(request.headers), prefix: "join:nin" });
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}
