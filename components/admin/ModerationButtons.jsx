"use client";

import { useState, useTransition } from "react";
import { Check, EyeOff, Loader2, ShieldAlert, X } from "lucide-react";
import { closeMemberReportAction, moderatePostAction } from "@/app/admin/actions";

const base = "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-bold disabled:opacity-60";

function useAction() {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const run = (fn) =>
    start(async () => {
      setError("");
      const r = await fn();
      if (r?.error) setError(r.error);
    });
  return { pending, error, run };
}

export function PostActions({ id }) {
  const { pending, error, run } = useAction();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        disabled={pending}
        onClick={() => confirm("Hide this post from every member?") && run(() => moderatePostAction(id, "hide"))}
        className={`${base} bg-flame text-white hover:bg-maroon`}
      >
        {pending ? <Loader2 className="size-4 animate-spin" /> : <EyeOff className="size-4" />} Hide post
      </button>
      <button disabled={pending} onClick={() => run(() => moderatePostAction(id, "clear"))} className={`${base} ring-1 ring-line hover:bg-sand`}>
        <Check className="size-4" /> Keep it, clear reports
      </button>
      {error && <span className="text-sm text-flame">{error}</span>}
    </div>
  );
}

export function MemberReportActions({ id }) {
  const { pending, error, run } = useAction();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button disabled={pending} onClick={() => run(() => closeMemberReportAction(id, "actioned"))} className={`${base} bg-ink text-white hover:bg-maroon`}>
        {pending ? <Loader2 className="size-4 animate-spin" /> : <ShieldAlert className="size-4" />} Dealt with
      </button>
      <button disabled={pending} onClick={() => run(() => closeMemberReportAction(id, "dismissed"))} className={`${base} ring-1 ring-line hover:bg-sand`}>
        <X className="size-4" /> Dismiss
      </button>
      {error && <span className="text-sm text-flame">{error}</span>}
    </div>
  );
}
