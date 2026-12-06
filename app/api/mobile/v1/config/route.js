import { phoneCodesOn } from "@/lib/member-auth";
import { premblyReady } from "@/lib/prembly";
import { site } from "@/lib/site";

/**
 * What the app needs before anyone signs in: the oldest app version still
 * supported (older ones are asked to update), contact details and links.
 * Public and cacheable.
 */
export function GET() {
  return Response.json(
    {
      apiVersion: 1,
      capabilities: { paymentIdempotencyRequired: true, authenticatedMediaRequired: true, phoneCodes: phoneCodesOn(), ninCheck: premblyReady() },
      minAppVersion: process.env.MIN_APP_VERSION || "1.0.0",
      contact: { phone: site.contact.phone, email: site.contact.email, whatsapp: site.links.whatsapp },
      links: {
        website: site.url,
        privacy: `${site.url}/privacy`,
        terms: `${site.url}/terms`,
        pledge: `${site.url}/pledge`,
        ethics: `${site.url}/ethics`,
        donate: site.links.donate,
      },
    },
    { headers: { "Cache-Control": "public, max-age=300" } }
  );
}
