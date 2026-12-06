"use client";

import { useActionState, useState } from "react";
import Image from "next/image";
import { Eye, EyeOff, Loader2, Lock, Mail } from "lucide-react";
import { signIn } from "@/app/admin/actions";

export const inputClass =
  "w-full rounded-2xl border border-line bg-white py-3.5 pl-11 pr-4 outline-none transition focus:border-ember focus:ring-4 focus:ring-ember/15";

/** The photo panel and logo shared by sign-in and first-time password screens. */
export function AuthFrame({ children }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-ink lg:block">
        <Image src="/images/gallery/g01.jpg" alt="" fill priority sizes="50vw" className="object-cover opacity-50" />
        <div className="absolute inset-0 bg-linear-to-t from-ink via-ink/40 to-transparent" />
        <div className="absolute inset-x-12 bottom-12 text-white">
          <p className="eyebrow text-ember">Valiant Movement</p>
          <p className="mt-4 max-w-md text-4xl font-bold leading-tight tracking-[-0.03em]">Every member, every ward, every polling unit.</p>
        </div>
      </div>
      <div className="flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-sm">
          <span className="grid size-14 place-items-center rounded-2xl bg-maroon">
            <Image src="/images/eagle.png" alt="Valiant Movement" width={40} height={40} className="size-10 object-contain" />
          </span>
          {children}
        </div>
      </div>
    </div>
  );
}

export default function LoginForm() {
  const [state, action, pending] = useActionState(signIn, null);
  const [show, setShow] = useState(false);

  return (
    <AuthFrame>
      <form action={action}>
        <h1 className="mt-8 text-3xl font-bold tracking-[-0.03em]">Admin sign in</h1>
        <p className="mt-2 text-stone">For Movement staff and state coordinators.</p>

        <label htmlFor="email" className="mt-8 block text-sm font-bold">
          Email
        </label>
        <div className="relative mt-2">
          <Mail className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-stone" />
          <input
            id="email"
            name="email"
            type="email"
            required
            autoFocus
            autoComplete="username"
            defaultValue={state?.email}
            className={inputClass}
          />
        </div>

        <label htmlFor="password" className="mt-5 block text-sm font-bold">
          Password
        </label>
        <div className="relative mt-2">
          <Lock className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-stone" />
          <input
            id="password"
            name="password"
            type={show ? "text" : "password"}
            required
            autoComplete="current-password"
            aria-invalid={state?.error ? true : undefined}
            className={`${inputClass} pr-12`}
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? "Hide password" : "Show password"}
            className="absolute right-2 top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-xl text-stone hover:bg-sand"
          >
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
        {state?.error && (
          <p role="alert" className="mt-3 text-sm font-semibold text-flame">
            {state.error}
          </p>
        )}

        <button
          type="submit"
          disabled={pending}
          className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-ink py-3.5 font-bold text-white transition hover:bg-maroon disabled:opacity-60"
        >
          {pending && <Loader2 className="size-4 animate-spin" />}
          Sign in
        </button>
        <p className="mt-6 text-sm text-stone">Forgot your password? Ask a Super admin to reset it from the Team page.</p>
      </form>
    </AuthFrame>
  );
}
