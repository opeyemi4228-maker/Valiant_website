"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { BadgeCheck, ChevronLeft, ChevronRight, Loader2, MapPin, Phone, RotateCcw, Search, Users, X, XCircle } from "lucide-react";
import clsx from "clsx";
import { setMemberStatus } from "@/app/admin/actions";
import { MEMBER_STATUSES } from "@/lib/admin/roles";
import { WhatsappIcon } from "@/components/ui";

const TZ = "Africa/Lagos";
const fmt = (n) => n.toLocaleString("en-NG");
const date = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });
const time = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
const initials = (name) =>
  name
    .split(" ")
    .filter((w) => /^\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

function StatusBadge({ status }) {
  const s = MEMBER_STATUSES[status] ?? MEMBER_STATUSES.pending;
  return <span className={clsx("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ring-1", s.tone)}>{s.label}</span>;
}

function NinBadge({ m }) {
  return m.hasNin ? (
    <span
      className={clsx(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ring-1",
        m.ninVerified ? "bg-sky-50 text-sky-800 ring-sky-200" : "bg-sand text-stone ring-line"
      )}
    >
      {m.ninVerified && <BadgeCheck className="size-3.5" />} NIN ••{m.ninLast4} {m.ninVerified ? "matched" : "not checked"}
    </span>
  ) : (
    <span className="text-xs text-stone">No NIN</span>
  );
}

function Detail({ label, children }) {
  return (
    <div className="py-3">
      <dt className="text-xs font-bold uppercase tracking-[0.12em] text-stone">{label}</dt>
      <dd className="mt-1 font-semibold">{children || "-"}</dd>
    </div>
  );
}

function Review({ member: m, onDone }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const act = (status, why = "") =>
    start(async () => {
      setError("");
      const result = await setMemberStatus(m.id, status, why);
      if (result?.error) setError(result.error);
      else onDone(status, why);
    });

  return (
    <div className="border-b border-line/60 px-6 py-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-bold uppercase tracking-[0.12em] text-stone">Verification</p>
        <StatusBadge status={m.status} />
      </div>
      {m.reviewedAt && (
        <p className="mt-2 text-sm text-stone">
          {MEMBER_STATUSES[m.status]?.label} by {m.reviewer ?? "a former admin"} on {date(m.reviewedAt)}
          {m.statusNote && <span className="mt-1 block rounded-xl bg-[#faf7f3] px-3 py-2 text-ink">{m.statusNote}</span>}
        </p>
      )}

      {rejecting ? (
        <div className="mt-3">
          <label htmlFor="reject-note" className="text-sm font-bold">
            Why is this registration being rejected?
          </label>
          <textarea
            id="reject-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={500}
            autoFocus
            placeholder="e.g. Duplicate of VM-LAG-000123, or phone number unreachable after three calls."
            className="mt-2 w-full rounded-xl border border-line px-3 py-2.5 text-sm outline-none focus:border-ember focus:ring-4 focus:ring-ember/15"
          />
          <div className="mt-2 flex gap-2">
            <button
              onClick={() => act("rejected", note)}
              disabled={pending}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-flame py-2.5 text-sm font-bold text-white hover:bg-flame/90 disabled:opacity-60"
            >
              {pending && <Loader2 className="size-4 animate-spin" />} Reject registration
            </button>
            <button onClick={() => setRejecting(false)} className="rounded-xl px-4 py-2.5 text-sm font-bold ring-1 ring-line hover:bg-sand">
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {m.status !== "verified" && (
            <button
              onClick={() => act("verified")}
              disabled={pending}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {pending ? <Loader2 className="size-4 animate-spin" /> : <BadgeCheck className="size-4" />} Mark verified
            </button>
          )}
          {m.status !== "rejected" && (
            <button
              onClick={() => setRejecting(true)}
              disabled={pending}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold text-flame ring-1 ring-flame/30 hover:bg-flame/5 disabled:opacity-60"
            >
              <XCircle className="size-4" /> Reject
            </button>
          )}
          {m.status !== "pending" && (
            <button
              onClick={() => act("pending")}
              disabled={pending}
              className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold ring-1 ring-line hover:bg-sand disabled:opacity-60"
            >
              <RotateCcw className="size-4" /> Back to pending
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-flame">
          {error}
        </p>
      )}
    </div>
  );
}

function Drawer({ member: m, canReview, onClose, onChange }) {
  useEffect(() => {
    const esc = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const wa = m.phone?.replace(/\D/g, "");
  return (
    <div className="fixed inset-0 z-50">
      <motion.button
        aria-label="Close"
        onClick={onClose}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]"
      />
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-label={m.name}
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-white shadow-2xl"
      >
        <div className="flex items-start gap-4 border-b border-line/60 p-6">
          <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-maroon text-lg font-bold text-ember">{initials(m.name)}</span>
          <div className="min-w-0 flex-1">
            <p className="text-xl font-bold tracking-[-0.02em]">{m.name}</p>
            <p className="font-mono text-sm text-stone">{m.reference}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <StatusBadge status={m.status} />
              <NinBadge m={m} />
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid size-10 place-items-center rounded-xl hover:bg-sand">
            <X className="size-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="flex gap-2 px-6 pt-5">
            <a href={`tel:${m.phone}`} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-ink py-3 text-sm font-bold text-white hover:bg-maroon">
              <Phone className="size-4" /> Call
            </a>
            <a
              href={`https://wa.me/${wa}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#25D366] py-3 text-sm font-bold text-ink"
            >
              <WhatsappIcon className="size-4" /> WhatsApp
            </a>
          </div>
          <div className="mt-5 border-t border-line/60">{canReview && <Review member={m} onDone={onChange} />}</div>

          <dl className="divide-y divide-line/50 px-6">
            <Detail label="Registered with">
              {m.registration === "nin" ? "NIN" : "Their details"}
              {m.hasNin && <span className="block text-xs font-normal text-stone">{m.ninVerified ? "Agrees with the NIN record at NIMC, which approves the membership." : "The NIN has not been checked with NIMC yet."}</span>}
            </Detail>
            <Detail label="Phone">{m.phone}</Detail>
            {m.email && <Detail label="Email">{m.email}</Detail>}
            <Detail label="Age">{m.age}</Detail>
            {m.dateOfBirth && (
              <Detail label="Date of birth">
                {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(m.dateOfBirth))}
              </Detail>
            )}
            <Detail label="Occupation">{m.occupation}</Detail>
            <Detail label="State">{m.state}</Detail>
            <Detail label="LGA">{m.lga}</Detail>
            <Detail label="Ward">{m.ward}</Detail>
            <Detail label="Polling unit">
              {m.pollingUnit}
              {m.pollingUnitCode && <span className="block font-mono text-xs font-normal text-stone">{m.pollingUnitCode}</span>}
            </Detail>
            <Detail label="Joined">
              {date(m.receivedAt)} at {time(m.receivedAt)}
            </Detail>
          </dl>
        </div>
      </motion.aside>
    </div>
  );
}

const STATUS_TABS = [
  ["", "All"],
  ["pending", "Pending"],
  ["verified", "Verified"],
  ["rejected", "Rejected"],
];

export default function MembersTable({ rows, total, page, pageSize, filters, states, canReview }) {
  const router = useRouter();
  const pathname = usePathname();
  const [navigating, start] = useTransition();
  const [query, setQuery] = useState(filters.q);
  // Keep the opened member even if a change moves them out of the filtered list.
  const [opened, setOpened] = useState(null);
  const open = opened ? (rows.find((r) => r.id === opened.id) ?? opened) : null;

  useEffect(() => setQuery(filters.q), [filters.q]);

  const go = (changes) => {
    const next = { ...filters, ...changes };
    const params = new URLSearchParams(Object.entries(next).filter(([k, v]) => v && k !== "page"));
    if (changes.page) params.set("page", String(changes.page));
    start(() => router.replace(`${pathname}${params.size ? `?${params}` : ""}`, { scroll: false }));
  };

  // Search as they type, once they pause.
  useEffect(() => {
    if (query === filters.q) return;
    const t = setTimeout(() => go({ q: query.trim() }), 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="overflow-hidden rounded-[1.5rem] bg-white ring-1 ring-line/60">
      <div className="flex flex-wrap items-center gap-3 border-b border-line/60 p-4 sm:p-5">
        <div className="relative min-w-56 flex-1">
          {navigating ? (
            <Loader2 className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 animate-spin text-rust" />
          ) : (
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-stone" />
          )}
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, phone, reference, occupation, LGA or ward"
            aria-label="Search members"
            className="w-full rounded-xl border border-line/80 bg-[#faf7f3] py-2.5 pl-10 pr-4 text-sm outline-none focus:border-ember focus:bg-white focus:ring-4 focus:ring-ember/15"
          />
        </div>
        {states && (
          <select
            value={filters.state}
            onChange={(e) => go({ state: e.target.value })}
            aria-label="Filter by state"
            className="rounded-xl border border-line/80 bg-white px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-ember"
          >
            <option value="">All states</option>
            {states.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        <select
          value={filters.nin}
          onChange={(e) => go({ nin: e.target.value })}
          aria-label="Filter by NIN"
          className="rounded-xl border border-line/80 bg-white px-3.5 py-2.5 text-sm font-semibold outline-none focus:border-ember"
        >
          <option value="">With or without NIN</option>
          <option value="yes">With NIN</option>
          <option value="no">Without NIN</option>
        </select>
        <div role="radiogroup" aria-label="Verification status" className="flex rounded-xl bg-[#f6f2ed] p-1">
          {STATUS_TABS.map(([v, label]) => (
            <button
              key={v}
              role="radio"
              aria-checked={filters.status === v}
              onClick={() => go({ status: v })}
              className={clsx("rounded-lg px-3 py-1.5 text-sm font-bold transition", filters.status === v ? "bg-white shadow-sm" : "text-stone hover:text-ink")}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className={clsx("overflow-x-auto transition-opacity", navigating && "opacity-60")}>
        <table className="w-full min-w-[64rem] text-sm">
          <thead>
            <tr className="border-b border-line/60 bg-[#faf7f3] text-left text-[11px] font-bold uppercase tracking-[0.12em] text-stone">
              <th className="px-5 py-3">Member</th>
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">Age</th>
              <th className="px-4 py-3">Occupation</th>
              <th className="px-4 py-3">Where they vote</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-5 py-3 text-right">Joined</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr
                key={m.id}
                onClick={() => setOpened(m)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setOpened(m))}
                tabIndex={0}
                aria-label={`Open ${m.name}`}
                className="cursor-pointer border-b border-line/40 outline-none transition-colors last:border-0 hover:bg-[#fdf8f2] focus-visible:bg-[#fdf3e6]"
              >
                <td className="px-5 py-3.5">
                  <div className="flex items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sand text-xs font-bold text-rust">{initials(m.name)}</span>
                    <div className="min-w-0">
                      <p className="truncate font-bold">{m.name}</p>
                      <p className="flex items-center gap-2 font-mono text-xs text-stone">
                        {m.reference}
                        {m.hasNin && <BadgeCheck className="size-3.5 text-sky-700" aria-label="Joined with NIN" />}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="whitespace-nowrap px-4 py-3.5 tabular-nums">{m.phone}</td>
                <td className="px-4 py-3.5 tabular-nums">{m.age ?? "-"}</td>
                <td className="max-w-40 truncate px-4 py-3.5">{m.occupation || "-"}</td>
                <td className="px-4 py-3.5">
                  <p className="font-semibold">{[m.lga, m.state].filter(Boolean).join(", ")}</p>
                  <p className="flex max-w-64 items-center gap-1 truncate text-xs text-stone">
                    <MapPin className="size-3 shrink-0" />
                    <span className="truncate">{[m.ward, m.pollingUnit].filter(Boolean).join(" · ")}</span>
                  </p>
                </td>
                <td className="px-4 py-3.5">
                  <StatusBadge status={m.status} />
                </td>
                <td className="whitespace-nowrap px-5 py-3.5 text-right text-stone">{date(m.receivedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <div className="grid place-items-center px-6 py-16 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-sand text-rust">
              <Users className="size-5" />
            </span>
            <p className="mt-4 font-bold">{Object.values(filters).some(Boolean) ? "No members match" : "No members yet"}</p>
            <p className="mt-1 text-sm text-stone">
              {Object.values(filters).some(Boolean) ? "Try a different search or filter." : "New sign-ups from the Join page appear here."}
            </p>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-4 border-t border-line/60 px-5 py-3.5 text-sm text-stone">
        <p>
          {total ? (
            <>
              Showing <strong className="text-ink">{fmt(page * pageSize + 1)} to {fmt(Math.min(total, (page + 1) * pageSize))}</strong> of{" "}
              <strong className="text-ink">{fmt(total)}</strong>
            </>
          ) : (
            "0 members"
          )}
        </p>
        <div className="flex items-center gap-1">
          <button
            onClick={() => go({ page: page })}
            disabled={page === 0 || navigating}
            aria-label="Previous page"
            className="grid size-9 place-items-center rounded-lg ring-1 ring-line hover:bg-sand disabled:opacity-40"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span className="px-2 tabular-nums">
            {page + 1} / {pages}
          </span>
          <button
            onClick={() => go({ page: page + 2 })}
            disabled={page >= pages - 1 || navigating}
            aria-label="Next page"
            className="grid size-9 place-items-center rounded-lg ring-1 ring-line hover:bg-sand disabled:opacity-40"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      </div>

      <AnimatePresence>
        {open && (
          <Drawer
            member={open}
            canReview={canReview}
            onClose={() => setOpened(null)}
            onChange={(status, note) =>
              setOpened({ ...open, status, statusNote: note || null, reviewedAt: status === "pending" ? null : new Date().toISOString(), reviewer: "you" })
            }
          />
        )}
      </AnimatePresence>
    </div>
  );
}
