import { Flag, ImageIcon, ShieldCheck, UserX } from "lucide-react";
import { requireAdmin } from "@/lib/admin/auth";
import { memberReports, reportedPosts } from "@/lib/admin/moderation";
import { MemberReportActions, PostActions } from "@/components/admin/ModerationButtons";
import { EmptyState, PageTitle, when } from "@/components/admin/ui";

export const metadata = { title: "Moderation" };

const REASON = {
  harassment: "Harassment",
  spam: "Spam",
  impersonation: "Impersonation",
  hate: "Hate speech",
  violence: "Violence",
  other: "Other",
};
const SCOPE = { ward: "Ward", lga: "LGA", state: "State", nation: "Everyone" };

export default async function ModerationPage() {
  const admin = await requireAdmin("moderation.manage");
  const [posts, people] = await Promise.all([reportedPosts(admin), memberReports(admin)]);

  return (
    <div className="mx-auto max-w-5xl space-y-10">
      <PageTitle
        kicker="Safety"
        title="Moderation"
        intro={`Posts members reported or the word filter flagged, and reports about members${admin.role === "coordinator" ? ` in ${admin.state}` : ""}. Reported members are never told who reported them.`}
      />

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <Flag className="size-5 text-rust" /> Posts to review <span className="text-stone">({posts.length})</span>
        </h2>
        {posts.length ? (
          <ul className="space-y-3">
            {posts.map((p) => (
              <li key={p.id} className="rounded-[1.5rem] bg-white p-6 ring-1 ring-line/60">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-bold">{p.author.name}</p>
                    <p className="text-sm text-stone">
                      {p.author.reference} · {p.author.state} · seen by {SCOPE[p.scope] ?? p.scope}
                    </p>
                  </div>
                  <p className="text-sm text-stone">{when(p.createdAt)}</p>
                </div>
                {p.body && <p className="mt-4 whitespace-pre-line leading-relaxed text-ink/85">{p.body}</p>}
                {p.photos > 0 && (
                  <p className="mt-2 flex items-center gap-1.5 text-sm text-stone">
                    <ImageIcon className="size-4" /> {p.photos} photo{p.photos > 1 ? "s" : ""}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {p.reports > 0 && (
                    <span className="rounded-full bg-flame/10 px-3 py-1 text-xs font-bold text-flame">
                      {p.reports} report{p.reports > 1 ? "s" : ""}
                      {p.reasons.length ? `: ${p.reasons.join(", ")}` : ""}
                    </span>
                  )}
                  {p.flags.map((f) => (
                    <span key={f} className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-800">
                      Flagged: {f}
                    </span>
                  ))}
                </div>
                <div className="mt-5">
                  <PostActions id={p.id} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState Icon={ShieldCheck} title="No posts to review" body="Posts members report, or that the word filter flags, appear here." />
        )}
      </section>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <UserX className="size-5 text-rust" /> Reports about members <span className="text-stone">({people.length})</span>
        </h2>
        {people.length ? (
          <ul className="space-y-3">
            {people.map((r) => (
              <li key={r.id} className="rounded-[1.5rem] bg-white p-6 ring-1 ring-line/60">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-bold">
                      {r.reported.name} <span className="font-normal text-stone">· {r.reported.reference}</span>
                    </p>
                    <p className="text-sm text-stone">
                      {r.reported.state}
                      {r.total > 1 && ` · reported ${r.total} times in all`}
                    </p>
                  </div>
                  <p className="text-sm text-stone">{when(r.createdAt)}</p>
                </div>
                <span className="mt-4 inline-block rounded-full bg-flame/10 px-3 py-1 text-xs font-bold text-flame">{REASON[r.reason] ?? r.reason}</span>
                {r.details && <p className="mt-3 whitespace-pre-line leading-relaxed text-ink/85">{r.details}</p>}
                <p className="mt-3 text-sm text-stone">
                  Reported by {r.reporter ? `${r.reporter.name} (${r.reporter.reference})` : "a member who has since left"}
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <MemberReportActions id={r.id} />
                  {r.reported.phone && (
                    <a href={`tel:${r.reported.phone}`} className="text-sm font-bold text-rust underline underline-offset-2">
                      Call {r.reported.phone}
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState Icon={ShieldCheck} title="No open reports" body="When a member reports another member from the app, it appears here." />
        )}
      </section>
    </div>
  );
}
