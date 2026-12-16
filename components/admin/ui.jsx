import clsx from "clsx";

export const fmt = (n) => (n ?? 0).toLocaleString("en-NG");

const TZ = "Africa/Lagos";

export const when = (iso) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: TZ });

export const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });

/** Kobo as naira: ₦12,500, or ₦12,500.50 when there are kobo. */
export const naira = (kobo) => {
  const n = Number(kobo ?? 0) / 100;
  return "₦" + n.toLocaleString("en-NG", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
};

/** One figure with its label and a line of context, for the top of a page. */
export function Stat({ label, value, note, Icon, tone = "bg-ember/12 text-rust" }) {
  return (
    <section className="flex flex-col rounded-[1.5rem] bg-white p-6 ring-1 ring-line/60">
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold text-ink/80">{label}</p>
        {Icon && (
          <span className={clsx("grid size-10 shrink-0 place-items-center rounded-xl", tone)}>
            <Icon className="size-[18px]" />
          </span>
        )}
      </div>
      <p className="mt-4 text-[2rem] font-bold leading-none tracking-[-0.04em] tabular-nums">{value ?? "Not available"}</p>
      {note && <p className="mt-auto pt-4 text-sm text-stone">{note}</p>}
    </section>
  );
}

export function Card({ className, children }) {
  return <section className={clsx("rounded-[1.5rem] bg-white p-6 ring-1 ring-line/60", className)}>{children}</section>;
}

export function PageTitle({ kicker, title, intro, children }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-6">
      <div>
        {kicker && <p className="text-xs font-bold uppercase tracking-[0.18em] text-rust">{kicker}</p>}
        <h1 className="mt-1.5 text-3xl font-bold tracking-[-0.03em] sm:text-[2.1rem]">{title}</h1>
        {intro && <p className="mt-2 max-w-2xl text-stone">{intro}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2.5">{children}</div>}
    </div>
  );
}

export function ButtonLink({ href, children, primary, download }) {
  return (
    <a
      href={href}
      download={download}
      className={clsx(
        "inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition",
        primary ? "bg-ink text-white hover:bg-maroon" : "bg-white text-ink ring-1 ring-line hover:ring-ink/25"
      )}
    >
      {children}
    </a>
  );
}

export function EmptyState({ Icon, title, body }) {
  return (
    <div className="grid place-items-center rounded-[1.5rem] bg-white px-6 py-20 text-center ring-1 ring-line/60">
      <span className="grid size-14 place-items-center rounded-2xl bg-sand text-rust">
        <Icon className="size-6" />
      </span>
      <p className="mt-5 text-lg font-bold">{title}</p>
      <p className="mt-1 max-w-sm text-stone">{body}</p>
    </div>
  );
}
