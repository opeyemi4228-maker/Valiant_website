import { confirmEmail } from "@/lib/accounts";
import { site } from "@/lib/site";

/** GET /api/auth/email?token=…: the link in the confirmation email. Shows a plain page either way. */
export async function GET(request) {
  const token = new URL(request.url).searchParams.get("token");
  const ok = await confirmEmail(token).catch(() => false);
  const title = ok ? "Email confirmed" : "This link has expired";
  const body = ok
    ? "You can now sign in to the Valiant app with your email and password."
    : "Open the Valiant app and go to Me, then Settings, to send a new link.";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Valiant Movement</title><meta name="robots" content="noindex">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F7F4EF;color:#120705;font-family:system-ui,-apple-system,sans-serif;padding:24px}
main{max-width:420px;text-align:center}h1{font-size:28px;margin:16px 0 8px}p{color:#6E625C;font-size:17px;line-height:1.5}
.mark{width:64px;height:64px;border-radius:20px;margin:auto;display:grid;place-items:center;font-weight:900;font-size:30px;color:#3F0D00;background:linear-gradient(135deg,#FFB352,#F7941D)}
a{display:inline-block;margin-top:16px;color:#C2410C;font-weight:700}</style></head>
<body><main><div class="mark">V</div><h1>${title}</h1><p>${body}</p><a href="${site.url}">valiants.me</a></main></body></html>`;
  return new Response(html, { status: ok ? 200 : 410, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
