import Link from "next/link";
import { CheckCircle2, Download, Mail, Phone } from "lucide-react";
import clsx from "clsx";
import { requireAdmin } from "@/lib/admin/auth";
import { listMessages } from "@/lib/admin/data";
import HandledButton from "@/components/admin/HandledButton";
import { ButtonLink, EmptyState, fmt, PageTitle, when } from "@/components/admin/ui";

export const metadata = { title: "Messages" };

const TABS = [
  ["open", "Needs reply"],
  ["handled", "Handled"],
  ["all", "All"],
];

export default async function MessagesPage({ searchParams }) {
  await requireAdmin("messages.view");
  const { view: raw } = await searchParams;
  const view = TABS.some(([v]) => v === raw) ? raw : "open";
  const messages = await listMessages({ handled: view === "all" ? undefined : view === "handled" });

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageTitle kicker="Inbox" title="Messages" intro="Messages from the Contact page. Mark each one handled once someone has replied.">
        <ButtonLink href="/admin/export/messages" primary>
          <Download className="size-4" /> Export CSV
        </ButtonLink>
      </PageTitle>

      <nav aria-label="Message views" className="flex w-fit rounded-xl bg-white p-1 ring-1 ring-line/60">
        {TABS.map(([v, label]) => (
          <Link
            key={v}
            href={v === "open" ? "/admin/messages" : `/admin/messages?view=${v}`}
            aria-current={view === v ? "page" : undefined}
            className={clsx("rounded-lg px-4 py-2 text-sm font-bold transition", view === v ? "bg-ink text-white" : "text-stone hover:text-ink")}
          >
            {label}
          </Link>
        ))}
      </nav>

      {messages.length ? (
        <ul className="space-y-3">
          {messages.map((m) => (
            <li key={m.id} className={clsx("rounded-[1.5rem] bg-white p-6 ring-1 ring-line/60", m.handledAt && "opacity-80")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-bold">{m.name}</p>
                  <span className="mt-1 inline-block rounded-full bg-ember/12 px-2.5 py-0.5 text-xs font-bold text-rust">{m.topic}</span>
                </div>
                <p className="text-sm text-stone">{when(m.receivedAt)}</p>
              </div>
              <p className="mt-4 whitespace-pre-line leading-relaxed text-ink/85">{m.message}</p>
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <a
                  href={`mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent(`Re: ${m.topic}`)}`}
                  className="inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-sm font-bold text-white hover:bg-maroon"
                >
                  <Mail className="size-4" /> Reply to {m.email}
                </a>
                {m.phone && (
                  <a href={`tel:${m.phone}`} className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold ring-1 ring-line hover:bg-sand">
                    <Phone className="size-4" /> {m.phone}
                  </a>
                )}
                <div className="ml-auto flex items-center gap-3">
                  {m.handledAt && (
                    <span className="flex items-center gap-1.5 text-sm text-emerald-700">
                      <CheckCircle2 className="size-4" /> Handled by {m.handler ?? "a former admin"}
                    </span>
                  )}
                  <HandledButton id={m.id} handled={Boolean(m.handledAt)} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          Icon={Mail}
          title={view === "open" ? "All caught up" : "No messages here"}
          body={view === "open" ? "Every message has been handled. New ones from the Contact page appear here." : "Messages sent from the Contact page appear here."}
        />
      )}
      {messages.length >= 500 && <p className="text-center text-sm text-stone">Showing the newest {fmt(500)}. Export to see them all.</p>}
    </div>
  );
}
