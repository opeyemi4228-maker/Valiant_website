/**
 * /.well-known/assetlinks.json (rewritten here in next.config.mjs). Lets
 * invite links open the Valiant app on Android. Needs ANDROID_CERT_SHA256:
 * the release signing certificate's SHA-256 fingerprint(s), comma-separated
 * (Play Console → App integrity, or `eas credentials`).
 */
export function GET() {
  const prints = (process.env.ANDROID_CERT_SHA256 || "")
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
  const body = prints.length
    ? [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: "me.valiants.app", sha256_cert_fingerprints: prints } }]
    : [];
  return Response.json(body, { headers: { "Cache-Control": "public, max-age=3600" } });
}
