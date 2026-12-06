"use client";

import { useActionState, useTransition } from "react";
import { Laptop, Loader2, Smartphone } from "lucide-react";
import { changePassword, revokeSession } from "@/app/admin/actions";
import { Card } from "@/components/admin/ui";

const field = "mt-2 w-full rounded-xl border border-line bg-white px-3.5 py-2.5 outline-none focus:border-ember focus:ring-4 focus:ring-ember/15";

/** "Chrome on Mac" from a user-agent string, near enough. */
function device(ua = "") {
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iPhone" : /Android/.test(ua) ? "Android" : /Mac OS/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return { label: os ? `${browser} on ${os}` : browser, mobile: /iPhone|Android|Mobile/.test(ua) };
}

const when = (iso) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });

function SessionRow({ s }) {
  const [pending, start] = useTransition();
  const d = device(s.userAgent ?? "");
  const Icon = d.mobile ? Smartphone : Laptop;
  return (
    <li className="flex items-center gap-4 py-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sand text-rust">
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          {d.label} {s.current && <span className="ml-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700">This device</span>}
        </p>
        <p className="text-sm text-stone">
          Active {when(s.lastSeenAt)} · signed in {when(s.createdAt)}
          {s.ip && s.ip !== "local" && ` · ${s.ip}`}
        </p>
      </div>
      {!s.current && (
        <button
          onClick={() => start(() => revokeSession(s.id))}
          disabled={pending}
          className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-bold text-flame ring-1 ring-flame/30 hover:bg-flame/5 disabled:opacity-60"
        >
          {pending && <Loader2 className="size-4 animate-spin" />} Sign out
        </button>
      )}
    </li>
  );
}

export default function AccountForms({ email, sessions }) {
  const [state, action, pending] = useActionState(changePassword, null);

  return (
    <>
      <Card>
        <h2 className="font-bold">Change password</h2>
        <p className="mt-0.5 text-sm text-stone">At least 10 characters. Changing it signs you out on every other device.</p>
        <form action={action} className="mt-5 grid gap-4 sm:grid-cols-3">
          <input type="text" name="username" autoComplete="username" defaultValue={email} hidden readOnly />
          <label className="block text-sm font-bold">
            Current password
            <input name="current" type="password" required autoComplete="current-password" className={field} />
          </label>
          <label className="block text-sm font-bold">
            New password
            <input name="password" type="password" required minLength={10} autoComplete="new-password" className={field} />
          </label>
          <label className="block text-sm font-bold">
            Type it again
            <input name="confirm" type="password" required minLength={10} autoComplete="new-password" className={field} />
          </label>
          <div className="flex flex-wrap items-center gap-4 sm:col-span-3">
            <button disabled={pending} className="inline-flex items-center gap-2 rounded-xl bg-ink px-5 py-2.5 text-sm font-bold text-white hover:bg-maroon disabled:opacity-60">
              {pending && <Loader2 className="size-4 animate-spin" />} Change password
            </button>
            {state?.error && (
              <p role="alert" className="text-sm font-semibold text-flame">
                {state.error}
              </p>
            )}
            {state?.ok && (
              <p role="status" className="text-sm font-semibold text-emerald-700">
                {state.ok}
              </p>
            )}
          </div>
        </form>
      </Card>

      <Card>
        <h2 className="font-bold">Where you&apos;re signed in</h2>
        <p className="mt-0.5 text-sm text-stone">Sign out any device you don&apos;t recognise, then change your password.</p>
        <ul className="mt-2 divide-y divide-line/50">
          {sessions.map((s) => (
            <SessionRow key={s.id} s={s} />
          ))}
        </ul>
      </Card>
    </>
  );
}
