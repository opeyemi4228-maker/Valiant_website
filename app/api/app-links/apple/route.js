/**
 * /.well-known/apple-app-site-association (rewritten here in next.config.mjs).
 * Lets invite links (https://valiants.me/register?ref=…) open the Valiant app
 * on iPhones that have it. Needs APPLE_TEAM_ID (the 10-character Team ID from
 * the Apple Developer account).
 */
export function GET() {
  const team = process.env.APPLE_TEAM_ID;
  const apps = team ? [`${team}.me.valiants.app`] : [];
  return Response.json(
    { applinks: { details: apps.length ? [{ appIDs: apps, components: [{ "/": "/register*" }, { "/": "/join*" }] }] : [] } },
    { headers: { "Cache-Control": "public, max-age=3600" } }
  );
}
