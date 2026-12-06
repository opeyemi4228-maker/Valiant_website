import { Download, Music, Phone, Play } from "lucide-react";
import { requireAdmin } from "@/lib/admin/auth";
import { listChoirs } from "@/lib/admin/data";
import { ButtonLink, EmptyState, fmt, PageTitle, when } from "@/components/admin/ui";

export const metadata = { title: "Choir entries" };

/** Only plain web links become clickable; anything else (javascript:, data:) is dropped. */
function safeLink(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export default async function ChoirsPage() {
  await requireAdmin("choirs.view");
  const choirs = await listChoirs();
  return (
    <div className="mx-auto max-w-[90rem] space-y-6">
      <PageTitle kicker="Programmes" title="Choir entries" intro={`${fmt(choirs.length)} choirs have entered the Valiant Choir Competition.`}>
        {choirs.length > 0 && (
          <ButtonLink href="/admin/export/choirs" primary>
            <Download className="size-4" /> Export CSV
          </ButtonLink>
        )}
      </PageTitle>

      {choirs.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {choirs.map((c) => {
            const video = safeLink(c.videoUrl);
            return (
              <article key={c.id} className="flex flex-col rounded-[1.5rem] bg-white p-6 ring-1 ring-line/60">
                <p className="font-mono text-xs text-stone">{c.reference}</p>
                <h2 className="mt-1 text-lg font-bold leading-snug">{c.choirName}</h2>
                <p className="text-sm text-stone">
                  {[c.church, c.denomination].filter(Boolean).join(" · ")}
                  {c.town && ` · ${c.town}`}
                </p>
                <dl className="mt-5 grid grid-cols-3 gap-3 rounded-2xl bg-[#faf7f3] p-4 text-center">
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-stone">Singers</dt>
                    <dd className="mt-1 text-lg font-bold tabular-nums">{c.members ?? "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-stone">Since</dt>
                    <dd className="mt-1 text-lg font-bold tabular-nums">{c.yearEstablished ?? "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-[0.1em] text-stone">Ages</dt>
                    <dd className="mt-1 text-lg font-bold tabular-nums">{c.youngest != null && c.oldest != null ? `${c.youngest} to ${c.oldest}` : "-"}</dd>
                  </div>
                </dl>
                <p className="mt-5 text-sm">
                  <span className="font-bold">{c.supervisorName}</span>
                  <span className="text-stone"> · supervisor</span>
                </p>
                <div className="mt-auto flex flex-wrap gap-2 pt-5">
                  {c.supervisorPhone && (
                    <a
                      href={`tel:${c.supervisorPhone}`}
                      className="inline-flex items-center gap-2 rounded-xl bg-ink px-3.5 py-2 text-sm font-bold text-white hover:bg-maroon"
                    >
                      <Phone className="size-4" /> Call
                    </a>
                  )}
                  {video && (
                    <a
                      href={video}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-bold ring-1 ring-line hover:bg-sand"
                    >
                      <Play className="size-4" /> Watch entry
                    </a>
                  )}
                </div>
                <p className="mt-4 text-xs text-stone">Entered {when(c.receivedAt)}</p>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState Icon={Music} title="No choir entries yet" body="Entries from the Choir Competition page appear here." />
      )}
    </div>
  );
}
