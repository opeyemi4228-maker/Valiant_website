import { site } from "@/lib/site";

/**
 * valiants.me/download/android: the Valiant App for Android, installed
 * directly while the Google Play listing isn't live. Once it is, this sends
 * people to Google Play instead, so the link stays good forever.
 */
export function GET(request) {
  const target = site.links.playStore || site.links.androidApk || new URL("/app#download", request.url).toString();
  return Response.redirect(target, 302);
}
