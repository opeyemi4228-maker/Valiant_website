import { site } from "@/lib/site";

/**
 * valiants.me/download: one link for flyers, WhatsApp messages and QR codes.
 * iPhones go to the App Store, Android phones to Google Play (or, until it is
 * live, the app to install directly), and everyone else to the app page.
 */
export function GET(request) {
  const ua = request.headers.get("user-agent") || "";
  const ios = /iPhone|iPad|iPod/i.test(ua);
  const android = /Android/i.test(ua);
  const target = (ios && site.links.appStore) || (android && (site.links.playStore || (site.links.androidApk && new URL("/download/android", request.url).toString()))) || new URL("/app#download", request.url).toString();
  return Response.redirect(target, 302);
}
