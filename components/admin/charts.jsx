"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";

const MARK = "#e8820c";
const PREV = "#b9aca1";
const fmt = (n) => n.toLocaleString("en-NG");
const dayLabel = (t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** Rounds the axis top up to a friendly number so gridlines land on whole values. */
function niceMax(v) {
  if (v <= 10) return Math.max(2, Math.ceil(v / 2) * 2);
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p) * p;
}

const RANGES = [7, 30, 90];

/**
 * Sign-ups per day for the chosen range, with the range before it dashed
 * behind for comparison. Hovering anywhere on the plot reads out that day.
 */
export function SignupsChart({ daily }) {
  const [range, setRange] = useState(30);
  const [hover, setHover] = useState(null);

  const { current, previous, max, total, prevTotal } = useMemo(() => {
    const current = daily.slice(-range);
    const previous = daily.slice(-range * 2, -range);
    const max = niceMax(Math.max(...current.map((d) => d.count), ...previous.map((d) => d.count)));
    const sum = (a) => a.reduce((s, d) => s + d.count, 0);
    return { current, previous, max, total: sum(current), prevTotal: sum(previous) };
  }, [daily, range]);

  const W = 600;
  const H = 220;
  const x = (i) => (current.length === 1 ? W / 2 : (i / (current.length - 1)) * W);
  const y = (v) => H - (v / max) * H;
  const path = (rows) => rows.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.count).toFixed(1)}`).join("");
  const area = `${path(current)}L${W},${H}L0,${H}Z`;
  const ticks = [0, max / 2, max];
  const labels = [0, Math.floor((current.length - 1) / 3), Math.floor(((current.length - 1) * 2) / 3), current.length - 1];

  const change = prevTotal ? Math.round(((total - prevTotal) / prevTotal) * 100) : null;
  const h = hover !== null ? current[hover] : null;

  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    setHover(Math.round(f * (current.length - 1)));
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-bold">Member sign-ups</h2>
          <p className="mt-0.5 text-sm text-stone">New members per day</p>
        </div>
        <div role="tablist" aria-label="Range" className="flex rounded-xl bg-[#f6f2ed] p-1">
          {RANGES.map((r) => (
            <button
              key={r}
              role="tab"
              aria-selected={range === r}
              onClick={() => setRange(r)}
              className={clsx(
                "rounded-lg px-3.5 py-1.5 text-sm font-bold transition",
                range === r ? "bg-white text-ink shadow-sm" : "text-stone hover:text-ink"
              )}
            >
              {r}D
            </button>
          ))}
        </div>
      </div>

      <div className="mt-6 grid flex-1 gap-8 md:grid-cols-[11rem_1fr]">
        <div>
          <p className="text-[2.5rem] font-bold leading-none tracking-[-0.04em] tabular-nums">{fmt(total)}</p>
          <p className="mt-3 text-sm text-stone">
            {change === null ? (
              total ? (
                <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 font-bold text-emerald-700">New</span>
              ) : (
                "No sign-ups yet"
              )
            ) : (
              <span className={clsx("rounded-md px-1.5 py-0.5 font-bold", change >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-flame/10 text-flame")}>
                {change >= 0 ? "▲" : "▼"} {Math.abs(change)}%
              </span>
            )}{" "}
            vs. {fmt(prevTotal)} the {range} days before
          </p>
          <div className="mt-6 space-y-2 text-sm text-stone">
            <p className="flex items-center gap-2.5">
              <span className="h-0.5 w-5 rounded-full" style={{ background: MARK }} /> This period
            </p>
            <p className="flex items-center gap-2.5">
              <span className="w-5 border-t-2 border-dashed" style={{ borderColor: PREV }} /> Previous period
            </p>
          </div>
        </div>

        <div className="flex flex-col pl-8">
          <div className="relative min-h-[220px] flex-1" onMouseMove={move} onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <div key={t} className="absolute -left-8 right-0 flex items-center" style={{ top: `${(1 - t / max) * 100}%`, height: 0 }}>
                <span className="w-6 text-right text-[11px] tabular-nums text-stone">{fmt(Math.round(t))}</span>
                <span className="ml-2 h-px flex-1 bg-line/70" />
              </div>
            ))}
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
              <defs>
                <linearGradient id="signup-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={MARK} stopOpacity="0.22" />
                  <stop offset="100%" stopColor={MARK} stopOpacity="0" />
                </linearGradient>
              </defs>
              {previous.length === current.length && (
                <path d={path(previous)} fill="none" stroke={PREV} strokeWidth="2" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
              )}
              <path d={area} fill="url(#signup-fill)" />
              <path d={path(current)} fill="none" stroke={MARK} strokeWidth="2.25" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
            {h && (
              <>
                <div className="pointer-events-none absolute inset-y-0 w-px bg-ink/25" style={{ left: `${(x(hover) / W) * 100}%` }} />
                <div
                  className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
                  style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(h.count) / H) * 100}%`, background: MARK }}
                />
                <div
                  className={clsx(
                    "pointer-events-none absolute top-0 z-10 w-max rounded-xl bg-ink px-3 py-2 text-xs text-white shadow-xl",
                    hover > current.length / 2 ? "-translate-x-[calc(100%+12px)]" : "translate-x-3"
                  )}
                  style={{ left: `${(x(hover) / W) * 100}%` }}
                >
                  <p className="font-bold">{dayLabel(h.day)}</p>
                  <p className="mt-1 text-white/80">
                    <span className="font-bold text-white">{fmt(h.count)}</span> joined
                    {previous[hover] && <span className="text-white/60"> · {fmt(previous[hover].count)} the period before</span>}
                  </p>
                </div>
              </>
            )}
          </div>
          <div className="relative mt-3 h-4">
            {labels.map((i) => (
              <span
                key={i}
                className={clsx("absolute whitespace-nowrap text-[11px] text-stone", i === 0 ? "" : i === current.length - 1 ? "-translate-x-full" : "-translate-x-1/2")}
                style={{ left: `${(x(i) / W) * 100}%` }}
              >
                {dayLabel(current[i].day)}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Upright bars with the tallest one in brand colour; hover reads out a bar. */
export function Columns({ rows, unit = "members", highlight = "max" }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...rows.map((r) => r.count));
  const top = rows.reduce((best, r, i) => (r.count > rows[best].count ? i : best), 0);

  return (
    <div className="flex h-48 items-end gap-2.5">
      {rows.map((r, i) => {
        const lit = highlight === "max" && r.count > 0 && i === top;
        return (
          <div
            key={r.label}
            className="relative flex h-full flex-1 flex-col items-center justify-end"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            {(hover === i || lit) && (
              <span className={clsx("mb-1.5 text-xs font-bold tabular-nums", hover === i && !lit ? "text-ink" : "text-ink")}>
                {fmt(r.count)}
              </span>
            )}
            <div
              className={clsx("w-full max-w-11 rounded-t-[10px] rounded-b-md transition-colors", lit ? "" : hover === i ? "bg-[#e3d6c8]" : "bg-[#eee6dc]")}
              style={{ height: `${Math.max(6, (r.count / max) * 82)}%`, background: lit ? `linear-gradient(${MARK}, #f7a845)` : undefined }}
              title={`${r.label}: ${fmt(r.count)} ${unit}`}
            />
            <span className={clsx("mt-2.5 text-xs font-semibold", lit ? "text-rust" : "text-stone")}>{r.label}</span>
          </div>
        );
      })}
    </div>
  );
}

/** A ranked list with a bar under each label, for states and occupations. */
export function RankBars({ rows, total, empty }) {
  if (!rows.length) return <p className="py-8 text-center text-sm text-stone">{empty}</p>;
  const max = rows[0].count;
  return (
    <ul className="space-y-3.5">
      {rows.map((r, i) => (
        <li key={r.label} title={`${r.label}: ${fmt(r.count)}`}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate font-semibold">{r.label}</span>
            <span className="shrink-0 tabular-nums text-stone">
              <span className="font-bold text-ink">{fmt(r.count)}</span>
              {total ? ` · ${Math.round((r.count / total) * 100)}%` : ""}
            </span>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-[#f3ece4]">
            <div className="h-full rounded-full" style={{ width: `${(r.count / max) * 100}%`, background: i === 0 ? MARK : "#f3b56b" }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
