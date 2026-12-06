"use client";

import { useActionState } from "react";
import { Loader2, Lock } from "lucide-react";
import { choosePassword, signOut } from "@/app/admin/actions";
import { AuthFrame, inputClass } from "@/components/admin/LoginForm";

export default function WelcomeForm({ name, email }) {
  const [state, action, pending] = useActionState(choosePassword, null);

  return (
    <AuthFrame>
      <form action={action}>
        <h1 className="mt-8 text-3xl font-bold tracking-[-0.03em]">Welcome, {name}</h1>
        <p className="mt-2 text-stone">
          Choose your own password to finish setting up <strong className="text-ink">{email}</strong>. Use at least 10 characters; a short sentence works well.
        </p>
        <input type="text" name="username" autoComplete="username" defaultValue={email} hidden readOnly />

        {[
          ["password", "New password"],
          ["confirm", "Type it again"],
        ].map(([id, label], i) => (
          <div key={id}>
            <label htmlFor={id} className={`${i ? "mt-5" : "mt-8"} block text-sm font-bold`}>
              {label}
            </label>
            <div className="relative mt-2">
              <Lock className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-stone" />
              <input id={id} name={id} type="password" required minLength={10} autoFocus={!i} autoComplete="new-password" className={inputClass} />
            </div>
          </div>
        ))}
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
          Save and continue
        </button>
      </form>
      <form action={signOut}>
        <button className="mt-4 text-sm font-semibold text-stone hover:text-ink">Not you? Sign out</button>
      </form>
    </AuthFrame>
  );
}
