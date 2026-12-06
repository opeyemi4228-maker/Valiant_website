"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { Check, Copy, KeyRound, Loader2, Pencil, Power, UserPlus, X } from "lucide-react";
import clsx from "clsx";
import { inviteAdmin, resetAdminPassword, setAdminActive, updateAdminRole } from "@/app/admin/actions";
import { ROLES } from "@/lib/admin/roles";

const TZ = "Africa/Lagos";
const ago = (iso) => {
  if (!iso) return "Never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });
};
const initials = (name) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

const field = "w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:border-ember focus:ring-4 focus:ring-ember/15";

function Modal({ title, onClose, children }) {
  useEffect(() => {
    const esc = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-ink/40 backdrop-blur-sm" />
      <div role="dialog" aria-modal="true" aria-label={title} className="relative w-full max-w-md rounded-[1.5rem] bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-xl font-bold tracking-[-0.02em]">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="grid size-9 place-items-center rounded-xl hover:bg-sand">
            <X className="size-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function RoleFields({ states, defaultRole = "admin", defaultState = "" }) {
  const [role, setRole] = useState(defaultRole);
  return (
    <>
      <fieldset className="mt-4">
        <legend className="text-sm font-bold">Role</legend>
        <div className="mt-2 space-y-2">
          {Object.entries(ROLES).map(([id, r]) => (
            <label
              key={id}
              className={clsx(
                "flex cursor-pointer items-start gap-3 rounded-xl p-3 ring-1 transition",
                role === id ? "bg-ember/8 ring-ember" : "ring-line hover:bg-sand/40"
              )}
            >
              <input type="radio" name="role" value={id} checked={role === id} onChange={() => setRole(id)} className="mt-1 accent-[#e8820c]" />
              <span>
                <span className="block text-sm font-bold">{r.label}</span>
                <span className="block text-xs text-stone">{r.note}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {role === "coordinator" && (
        <label className="mt-4 block">
          <span className="text-sm font-bold">State</span>
          <select name="state" defaultValue={defaultState} required className={clsx(field, "mt-2")}>
            <option value="">Select state</option>
            {states.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

/** Shown once, straight after creating or resetting: the server never shows it again. */
function Credentials({ result, onClose }) {
  const [copied, setCopied] = useState(false);
  const text = `Valiant Admin sign-in\n${location.origin}/admin/login\nEmail: ${result.email}\nTemporary password: ${result.password}\nYou'll choose your own password when you first sign in.`;
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
  };
  return (
    <Modal title="Share these sign-in details" onClose={onClose}>
      <p className="mt-2 text-sm text-stone">
        Send them to {result.name} privately, for example by WhatsApp. This password is shown only once and must be changed at first sign-in.
      </p>
      <div className="mt-5 space-y-2 rounded-2xl bg-[#faf7f3] p-4 text-sm">
        <p>
          <span className="text-stone">Email</span>
          <br />
          <strong>{result.email}</strong>
        </p>
        <p>
          <span className="text-stone">Temporary password</span>
          <br />
          <strong className="font-mono text-lg tracking-wide">{result.password}</strong>
        </p>
      </div>
      <button onClick={copy} className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-ink py-3 text-sm font-bold text-white hover:bg-maroon">
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? "Copied" : "Copy sign-in details"}
      </button>
    </Modal>
  );
}

function InviteForm({ states, onDone }) {
  const [state, action, pending] = useActionState(inviteAdmin, null);
  useEffect(() => {
    if (state?.ok) onDone(state);
  }, [state, onDone]);
  return (
    <form action={action}>
      <label className="mt-4 block">
        <span className="text-sm font-bold">Full name</span>
        <input name="name" required autoFocus className={clsx(field, "mt-2")} />
      </label>
      <label className="mt-4 block">
        <span className="text-sm font-bold">Email</span>
        <input name="email" type="email" required className={clsx(field, "mt-2")} />
      </label>
      <RoleFields states={states} />
      {state?.error && (
        <p role="alert" className="mt-3 text-sm font-semibold text-flame">
          {state.error}
        </p>
      )}
      <button disabled={pending} className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-ink py-3 text-sm font-bold text-white hover:bg-maroon disabled:opacity-60">
        {pending && <Loader2 className="size-4 animate-spin" />} Add to team
      </button>
    </form>
  );
}

function RoleForm({ member, states, onDone }) {
  const [state, action, pending] = useActionState(updateAdminRole, null);
  useEffect(() => {
    if (state?.ok) onDone();
  }, [state, onDone]);
  return (
    <form action={action}>
      <input type="hidden" name="id" value={member.id} />
      <RoleFields states={states} defaultRole={member.role} defaultState={member.state ?? ""} />
      <p className="mt-3 text-xs text-stone">{member.name} will be signed out so the change takes effect at once.</p>
      {state?.error && (
        <p role="alert" className="mt-3 text-sm font-semibold text-flame">
          {state.error}
        </p>
      )}
      <button disabled={pending} className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-ink py-3 text-sm font-bold text-white hover:bg-maroon disabled:opacity-60">
        {pending && <Loader2 className="size-4 animate-spin" />} Save role
      </button>
    </form>
  );
}

export default function TeamManager({ team, meId, states }) {
  const [modal, setModal] = useState(null);
  const [error, setError] = useState("");
  const [busy, start] = useTransition();

  const run = (fn) =>
    start(async () => {
      setError("");
      const result = await fn();
      if (result?.error) setError(result.error);
      else if (result?.password) setModal({ kind: "credentials", result });
    });

  const close = () => setModal(null);
  const active = team.filter((m) => m.active).length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-stone">
          {active} active {active === 1 ? "account" : "accounts"}
          {team.length > active && `, ${team.length - active} deactivated`}
        </p>
        <button
          onClick={() => setModal({ kind: "invite" })}
          className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2.5 text-sm font-bold text-white hover:bg-maroon"
        >
          <UserPlus className="size-4" /> Add a team member
        </button>
      </div>
      {error && (
        <p role="alert" className="rounded-2xl bg-flame/10 px-4 py-3 text-sm font-semibold text-flame">
          {error}
        </p>
      )}

      <div className="overflow-hidden rounded-[1.5rem] bg-white ring-1 ring-line/60">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-sm">
            <thead>
              <tr className="border-b border-line/60 bg-[#faf7f3] text-left text-[11px] font-bold uppercase tracking-[0.12em] text-stone">
                <th className="px-5 py-3">Person</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Last sign-in</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {team.map((m) => {
                const me = m.id === meId;
                return (
                  <tr key={m.id} className={clsx("border-b border-line/40 last:border-0", !m.active && "bg-[#faf7f3] text-stone")}>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <span className={clsx("grid size-9 shrink-0 place-items-center rounded-xl text-xs font-bold", m.active ? "bg-maroon text-ember" : "bg-line text-stone")}>
                          {initials(m.name)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-bold text-ink">
                            {m.name} {me && <span className="font-semibold text-stone">(you)</span>}
                          </p>
                          <p className="truncate text-xs text-stone">{m.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-semibold">{ROLES[m.role].label}</p>
                      {m.state && <p className="text-xs text-stone">{m.state}</p>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">{ago(m.lastLoginAt)}</td>
                    <td className="px-4 py-3.5">
                      {!m.active ? (
                        <span className="rounded-full bg-line/60 px-2 py-0.5 text-xs font-bold">Deactivated</span>
                      ) : m.invited ? (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800 ring-1 ring-amber-200">Awaiting first sign-in</span>
                      ) : (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200">Active</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      {!me && (
                        <div className="flex justify-end gap-1">
                          {m.active && (
                            <>
                              <button
                                onClick={() => setModal({ kind: "role", member: m })}
                                title="Change role"
                                aria-label={`Change ${m.name}'s role`}
                                className="grid size-9 place-items-center rounded-lg text-stone hover:bg-sand hover:text-ink"
                              >
                                <Pencil className="size-4" />
                              </button>
                              <button
                                onClick={() => confirm(`Reset ${m.name}'s password? They'll be signed out and given a new temporary password.`) && run(() => resetAdminPassword(m.id))}
                                disabled={busy}
                                title="Reset password"
                                aria-label={`Reset ${m.name}'s password`}
                                className="grid size-9 place-items-center rounded-lg text-stone hover:bg-sand hover:text-ink"
                              >
                                <KeyRound className="size-4" />
                              </button>
                            </>
                          )}
                          <button
                            onClick={() =>
                              (m.active ? confirm(`Deactivate ${m.name}? They'll be signed out and can't sign in until reactivated.`) : true) &&
                              run(() => setAdminActive(m.id, !m.active))
                            }
                            disabled={busy}
                            title={m.active ? "Deactivate" : "Reactivate"}
                            aria-label={`${m.active ? "Deactivate" : "Reactivate"} ${m.name}`}
                            className={clsx(
                              "grid size-9 place-items-center rounded-lg",
                              m.active ? "text-stone hover:bg-flame/10 hover:text-flame" : "text-emerald-700 hover:bg-emerald-50"
                            )}
                          >
                            <Power className="size-4" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {modal?.kind === "invite" && (
        <Modal title="Add a team member" onClose={close}>
          <InviteForm states={states} onDone={(result) => setModal({ kind: "credentials", result })} />
        </Modal>
      )}
      {modal?.kind === "role" && (
        <Modal title={`Change ${modal.member.name}'s role`} onClose={close}>
          <RoleForm member={modal.member} states={states} onDone={close} />
        </Modal>
      )}
      {modal?.kind === "credentials" && <Credentials result={modal.result} onClose={close} />}
    </>
  );
}
