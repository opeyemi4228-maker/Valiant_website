import { reply } from "@/lib/mobile-api";
import { lookupForRegistration } from "@/lib/registration";
import { clientIp, readJson } from "@/lib/submissions";

/**
 * Registering the easy way, step one: POST { nin, phone, ninConsent: true }
 * finds the member's details. Step two is POST /register with `ninTicket`.
 */
export async function POST(request) {
  const { status, body } = await lookupForRegistration(await readJson(request), { ip: clientIp(request.headers), prefix: "app:nin" });
  return reply(body, status);
}
