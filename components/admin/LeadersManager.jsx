"use client";

import { useActionState, useState, useTransition } from "react";
import { Crown, Loader2, Network, UserMinus, UserPlus } from "lucide-react";
import clsx from "clsx";
import { appointLeader, endLeader } from "@/app/admin/actions";
import { Card, day, fmt } from "@/components/admin/ui";

const field = "w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:border-ember focus:ring-4 focus:ring-ember/15";
const LEVELS = [
  { id: "super", label: "Super Admin", note: "Can fill any seat in the app, at any level." },
  { id: "national", label: "National Coordinator", note: "Appoints everyone: their Secretary and Finance Director, and every seat in every state." },
  { id: "state", label: "State Coordinator", note: "Appoints everyone in one state: their Secretary and Finance Director, down to the polling units." },
];
const CHAIN = [
  ["super", "Super Admins"],
  ["national", "National officers"],
  ["state", "State officers"],
  ["lga", "LGA officers"],
  ["ward", "Ward officers"],
  ["pu", "Polling unit officers"],
];

export default function LeadersManager({ seats, counts, states }) {
  const [state, action, pending] = useActionState(appointLeader, null);
  const [level, setLevel] = useState("national");
  const [error, setError] = useState("");
  const [busy, start] = useTransition();

  const end = (seat) => {
    if (!confirm(`End ${seat.name}'s appointment as ${seat.title}? They'll be told.`)) return;
    start(async () => {
      setError("");
      const r = await endLeader(seat.id);
      if (r?.error) setError(r.error);
    });
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {CHAIN.map(([id, label]) => (
            <Card key={id} className="!p-4">
              <p className="text-xs font-bold text-stone">{label}</p>
              <p className="mt-1 text-2xl font-bold">{fmt(counts[id])}</p>
            </Card>
          ))}
        </div>

        <Card className="!p-0">
          <div className="flex items-center gap-2 border-b border-line/60 px-6 py-4">
            <Network className="size-5 text-rust" />
            <h2 className="font-bold">National and state leaders</h2>
          </div>
          {error && (
            <p role="alert" className="px-6 pt-4 text-sm font-semibold text-flame">
              {error}
            </p>
          )}
          {seats.length === 0 ? (
            <p className="px-6 py-10 text-center text-stone">No one has been appointed yet. Start with the National Coordinator.</p>
          ) : (
            <ul className="divide-y divide-line/60">
              {seats.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-4 px-6 py-4">
                  <span className={clsx("grid size-10 place-items-center rounded-xl text-xs font-black", s.level === "super" ? "bg-ink text-ember" : s.level === "national" ? "bg-maroon text-white" : "bg-ember/15 text-rust")}>
                    {s.level === "super" ? <Crown className="size-4" /> : s.level === "national" ? `N${s.role === "secretary" ? "S" : s.role === "finance" ? "F" : "C"}` : `S${s.role === "secretary" ? "S" : s.role === "finance" ? "F" : "C"}`}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{s.name}</p>
                    <p className="text-sm text-stone">
                      {s.title} · {s.area} · {s.reference} · {s.phone}
                    </p>
                    <p className="text-xs text-stone">
                      Since {day(s.since)} · appointed by {s.appointedBy}
                    </p>
                  </div>
                  <button onClick={() => end(s)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-bold text-flame ring-1 ring-line hover:bg-flame/5 disabled:opacity-50">
                    <UserMinus className="size-4" /> End
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="h-fit">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <UserPlus className="size-5 text-rust" /> Appoint a leader
        </h2>
        <p className="mt-1 text-sm text-stone">The member must already be registered. They're told in the app at once.</p>
        <form action={action} className="mt-4 space-y-4">
          <label className="block">
            <span className="text-sm font-bold">Member</span>
            <input name="who" required placeholder="Phone, email or VM- number" className={clsx(field, "mt-2")} />
          </label>
          <fieldset>
            <legend className="text-sm font-bold">Seat</legend>
            <div className="mt-2 space-y-2">
              {LEVELS.map((l) => (
                <label key={l.id} className={clsx("flex cursor-pointer items-start gap-3 rounded-xl p-3 ring-1 transition", level === l.id ? "bg-ember/8 ring-ember" : "ring-line hover:bg-sand/40")}>
                  <input type="radio" name="level" value={l.id} checked={level === l.id} onChange={() => setLevel(l.id)} className="mt-1 accent-[#e8820c]" />
                  <span>
                    <span className="block text-sm font-bold">{l.label}</span>
                    <span className="block text-xs text-stone">{l.note}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          {level === "state" && (
            <label className="block">
              <span className="text-sm font-bold">State</span>
              <select name="state" required defaultValue="" className={clsx(field, "mt-2")}>
                <option value="">Select state</option>
                {states.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="verify" className="accent-[#e8820c]" /> Verify them now if they're still pending
          </label>
          {state?.error && (
            <p role="alert" className="text-sm font-semibold text-flame">
              {state.error}
            </p>
          )}
          {state?.ok && (
            <p role="status" className="text-sm font-semibold text-emerald-700">
              {state.message}
            </p>
          )}
          <button disabled={pending} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-ink py-3 text-sm font-bold text-white hover:bg-maroon disabled:opacity-60">
            {pending && <Loader2 className="size-4 animate-spin" />} Appoint
          </button>
        </form>
      </Card>
    </div>
  );
}
