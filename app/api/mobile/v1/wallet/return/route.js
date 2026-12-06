/**
 * GET /wallet/return: where Monnify's checkout sends the member afterwards.
 * The app's in-app browser closes on its own; this page is only seen if it
 * doesn't, so it says plainly what to do next.
 */
export function GET() {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Payment received</title><style>body{font-family:system-ui,sans-serif;background:#120705;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}
h1{font-size:24px;margin:0 0 8px}p{opacity:.75;line-height:1.5;margin:0}</style></head>
<body><main><h1>Thank you</h1><p>Return to the Valiant app. Your wallet updates as soon as the payment is confirmed.</p></main></body></html>`;
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
