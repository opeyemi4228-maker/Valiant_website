"use client";

import { useTransition } from "react";
import { Check, Loader2, RotateCcw } from "lucide-react";
import { setHandled } from "@/app/admin/actions";

export default function HandledButton({ id, handled }) {
  const [pending, start] = useTransition();
  return (
    <button
      onClick={() => start(() => setHandled(id, !handled))}
      disabled={pending}
      className={
        handled
          ? "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-bold text-stone ring-1 ring-line hover:bg-sand disabled:opacity-60"
          : "inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
      }
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : handled ? <RotateCcw className="size-4" /> : <Check className="size-4" />}
      {handled ? "Reopen" : "Mark handled"}
    </button>
  );
}
