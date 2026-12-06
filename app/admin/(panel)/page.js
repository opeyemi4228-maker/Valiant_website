import Link from "next/link";
import { ArrowRight, BadgeCheck, CalendarDays, CheckCircle2, Clock, Download, Fingerprint, Mail, MapPin, Users } from "lucide-react";
import clsx from "clsx";
import { requireAdmin } from "@/lib/admin/auth";
import { counts, overview, TOTAL_POLLING_UNITS } from "@/lib/admin/data";
import { can, MEMBER_STATUSES } from "@/lib/admin/roles";
import { Columns, RankBars, SignupsChart } from "@/components/admin/charts";
import { ButtonLink, Card, fmt, PageTitle, when } from "@/components/admin/ui";

export const metadata = { title: "Overview" };

function Delta({ now, before }) {
  if (!before) return now ? <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-xs font-bold text-emerald-700">New</span> : null;
  const pct = Math.round(((now - before) / before) * 100);
  return (
    <span className={clsx("rounded-md px-1.5 py-0.5 text-xs font-bold", pct >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-flame/10 text-flame")}>
      {pct >= 0 ? "▲" : "▼"} {Math.abs(pct)}%
    </span>
  );
}

function Kpi({ label, Icon, tone, value, badge, bar, note }) {
  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold text-ink/80">{label}</p>
        <span className={clsx("grid size-10 shrink-0 place-items-center rounded-xl", tone)}>
          <Icon className="size-[18px]" />
        </span>
      </div>
      <div className="mt-4 flex items-center gap-2.5">
        <p className="text-[2.1rem] font-bold leading-none tracking-[-0.04em] tabular-nums">{value}</p>
        {badge}
      </div>
      {bar !== undefined && (
        <div className="mt-4 h-1.5 rounded-full bg-[#f3ece4]">
          <div className="h-full rounded-full bg-ember" style={{ width: `${Math.max(bar > 0 ? 2 : 0, Math.min(100, bar))}%` }} />
        </div>
      )}
      <p className="mt-auto pt-4 text-sm text-stone">{note}</p>
    </Card>
  );
}

const pct = (n, of) => (of ? Math.round((n / of) * 100) : 0);

export default async function OverviewPage() {
  const admin = await requireAdmin();
  const [s, badges] = await Promise.all([overview(admin), counts(admin)]);
  const coordinator = admin.role === "coordinator";
  const coverage = (s.units / TOTAL_POLLING_UNITS) * 100;
  const busiest = s.weekdays.reduce((a, b) => (b.count > a.count ? b : a));
  const busiestName = { Sun: "Sundays", Mon: "Mondays", Tue: "Tuesdays", Wed: "Wednesdays", Thu: "Thursdays", Fri: "Fridays", Sat: "Saturdays" }[busiest.label];

  const todo = [
    badges.pending > 0 && {
      href: "/admin/members?status=pending",
      Icon: Clock,
      text: `${fmt(badges.pending)} ${badges.pending === 1 ? "member is" : "members are"} waiting for verification`,
    },
    can(admin, "messages.view") &&
      badges.unread > 0 && {
        href: "/admin/messages",
        Icon: Mail,
        text: `${fmt(badges.unread)} ${badges.unread === 1 ? "message needs" : "messages need"} a reply`,
      },
  ].filter(Boolean);

  return (
    <div className="mx-auto max-w-[90rem] space-y-6">
      <PageTitle
        kicker={coordinator ? `${admin.state} chapter` : "Valiant Movement"}
        title="Overview"
        intro={
          coordinator
            ? `Members in ${admin.state}, where they vote, and how fast the chapter is growing.`
            : "Every member who has joined through the website, where they vote, and how fast the Movement is growing."
        }
      >
        <span className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-stone ring-1 ring-line">
          <CalendarDays className="size-4" /> As of {when(new Date().toISOString())}
        </span>
        <ButtonLink href="/admin/members">
          <Users className="size-4" /> Members
        </ButtonLink>
        <ButtonLink href="/admin/export/members" primary>
          <Download className="size-4" /> Export CSV
        </ButtonLink>
      </PageTitle>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi
          label="Members"
          Icon={Users}
          tone="bg-ember/12 text-rust"
          value={fmt(s.total)}
          badge={<Delta now={s.last30} before={s.prev30} />}
          note={`+${fmt(s.last30)} in 30 days, vs. ${fmt(s.prev30)} the 30 before · ${fmt(s.thisWeek)} this week · ${fmt(s.today)} today`}
        />
        <Kpi
          label="Verified"
          Icon={BadgeCheck}
          tone="bg-emerald-50 text-emerald-700"
          value={`${pct(s.verified, s.total)}%`}
          bar={pct(s.verified, s.total)}
          note={`${fmt(s.verified)} verified · ${fmt(s.pending)} pending · ${fmt(s.rejected)} rejected`}
        />
        <Kpi
          label="NIN provided"
          Icon={Fingerprint}
          tone="bg-sky-50 text-sky-700"
          value={`${pct(s.withNin, s.total)}%`}
          bar={pct(s.withNin, s.total)}
          note={`${fmt(s.withNin)} of ${fmt(s.total)} members joined with their NIN`}
        />
        <Kpi
          label="Polling unit coverage"
          Icon={MapPin}
          tone="bg-amber-50 text-amber-700"
          value={coverage > 0 && coverage < 1 ? "<1%" : `${Math.round(coverage)}%`}
          bar={coverage}
          note={`${fmt(s.units)} of ${fmt(TOTAL_POLLING_UNITS)} units · ${fmt(s.wards)} wards${coordinator ? "" : ` · ${s.states} states`}`}
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="flex flex-col xl:col-span-2">
          <SignupsChart daily={s.daily} />
        </Card>
        <div className="space-y-6">
          <Card>
            <h2 className="font-bold">To do</h2>
            {todo.length ? (
              <ul className="mt-4 space-y-2">
                {todo.map(({ href, Icon, text }) => (
                  <li key={href}>
                    <Link href={href} className="group flex items-center gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 transition hover:bg-amber-100">
                      <Icon className="size-5 shrink-0" />
                      <span className="flex-1">{text}</span>
                      <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 flex items-center gap-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
                <CheckCircle2 className="size-5 shrink-0" /> Nothing needs attention right now.
              </p>
            )}
          </Card>
          <Card>
            <h2 className="font-bold">Busiest sign-up days</h2>
            <p className="mt-0.5 text-sm text-stone">{busiest.count ? `${busiestName} bring the most members. Last 90 days.` : "Sign-ups by weekday, last 90 days."}</p>
            <div className="mt-6">
              <Columns rows={s.weekdays} />
            </div>
          </Card>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <h2 className="font-bold">{coordinator ? "Top LGAs" : "Top states"}</h2>
          <p className="mt-0.5 text-sm text-stone">Where members vote</p>
          <div className="mt-6">
            <RankBars rows={s.byPlace} total={s.total} empty="No members yet." />
          </div>
        </Card>
        <Card>
          <h2 className="font-bold">Age groups</h2>
          <p className="mt-0.5 text-sm text-stone">{s.medianAge ? `Median age ${s.medianAge}` : "Members by age"}</p>
          <div className="mt-8">
            <Columns rows={s.ageBands} />
          </div>
        </Card>
        <Card>
          <h2 className="font-bold">Occupations</h2>
          <p className="mt-0.5 text-sm text-stone">The most common, as members wrote them</p>
          <div className="mt-6">
            <RankBars rows={s.occupations} total={s.total} empty="No occupations recorded yet." />
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden p-0">
        <div className="flex items-center justify-between p-6 pb-4">
          <h2 className="font-bold">Newest members</h2>
          <Link href="/admin/members" className="inline-flex items-center gap-1.5 text-sm font-bold text-rust hover:text-ink">
            View all <ArrowRight className="size-4" />
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[46rem] text-sm">
            <thead>
              <tr className="border-y border-line/60 bg-[#faf7f3] text-left text-[11px] font-bold uppercase tracking-[0.12em] text-stone">
                <th className="px-6 py-3">Member</th>
                <th className="px-4 py-3">Age</th>
                <th className="px-4 py-3">Occupation</th>
                <th className="px-4 py-3">Where they vote</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-6 py-3 text-right">Joined</th>
              </tr>
            </thead>
            <tbody>
              {s.newest.map((m) => (
                <tr key={m.id} className="border-b border-line/40 last:border-0">
                  <td className="px-6 py-3.5">
                    <Link href={`/admin/members?q=${encodeURIComponent(m.reference)}`} className="font-bold hover:text-rust">
                      {m.name}
                    </Link>
                    <p className="font-mono text-xs text-stone">{m.reference}</p>
                  </td>
                  <td className="px-4 py-3.5 tabular-nums">{m.age ?? "-"}</td>
                  <td className="px-4 py-3.5">{m.occupation || "-"}</td>
                  <td className="px-4 py-3.5">
                    <p className="font-semibold">{[m.lga, m.state].filter(Boolean).join(", ")}</p>
                    <p className="text-xs text-stone">{m.ward}</p>
                  </td>
                  <td className="px-4 py-3.5">
                    <span className={clsx("rounded-full px-2 py-0.5 text-xs font-bold ring-1", MEMBER_STATUSES[m.status]?.tone)}>{MEMBER_STATUSES[m.status]?.label}</span>
                  </td>
                  <td className="whitespace-nowrap px-6 py-3.5 text-right text-stone">{when(m.receivedAt)}</td>
                </tr>
              ))}
              {!s.newest.length && (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-stone">
                    No members yet. New sign-ups from the Join page appear here.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
