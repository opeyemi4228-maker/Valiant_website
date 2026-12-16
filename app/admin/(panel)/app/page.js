import Link from "next/link";
import { Activity, BellRing, CalendarDays, Flag, MessageCircle, Newspaper, Phone, Smartphone } from "lucide-react";
import { requireAdmin } from "@/lib/admin/auth";
import { appOverview } from "@/lib/admin/platform";
import { Columns, RankBars } from "@/components/admin/charts";
import { Card, fmt, PageTitle, Stat, when } from "@/components/admin/ui";

export const metadata = { title: "App activity" };

const PLATFORM = { android: "Android", ios: "iPhone", web: "Web", other: "Other" };
const weekday = (iso) => new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));

function Line({ label, value }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-2.5">
      <span className="text-stone">{label}</span>
      <span className="font-bold tabular-nums">{value ?? "Not available"}</span>
    </li>
  );
}

export default async function AppActivityPage() {
  await requireAdmin("app.view");
  const a = await appOverview();
  const p = a.people;
  const devices = a.platforms.reduce((n, r) => n + r.members, 0);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageTitle kicker="Valiant App" title="App activity" intro="Who uses the Valiant App, on which phones, and what they do there: posts, chats, calls and meetings." />

      {(a.safety?.members > 0 || a.safety?.posts > 0) && (
        <Link
          href="/admin/moderation"
          className="flex items-center gap-3 rounded-2xl bg-flame/10 px-5 py-4 font-semibold text-flame ring-1 ring-flame/25 hover:bg-flame/15"
        >
          <Flag className="size-5 shrink-0" />
          {fmt(a.safety.members)} open reports about members and {fmt(a.safety.posts)} flagged posts are waiting in Moderation.
        </Link>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Signed in to the app" Icon={Smartphone} value={p ? fmt(p.signed_in) : null} note="Members with a current app session." />
        <Stat label="Active today" Icon={Activity} tone="bg-emerald-50 text-emerald-700" value={p ? fmt(p.day) : null} note="Opened the app in the last 24 hours." />
        <Stat label="Active this week" Icon={Activity} tone="bg-sand text-ink" value={p ? fmt(p.week) : null} note="In the last 7 days." />
        <Stat label="Active this month" Icon={Activity} tone="bg-ink text-ember" value={p ? fmt(p.month) : null} note="In the last 30 days." />
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <h2 className="font-bold">The last 14 days</h2>
          <p className="mt-1 text-sm text-stone">Chat messages and posts sent each day.</p>
          <div className="mt-6">
            {a.daily.some((d) => d.posts || d.messages) ? (
              <Columns rows={a.daily.map((d) => ({ label: weekday(d.day).slice(0, 2), count: d.posts + d.messages }))} unit="messages and posts" />
            ) : (
              <p className="py-12 text-center text-sm text-stone">No posts or messages in the last 14 days.</p>
            )}
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <h2 className="flex items-center gap-2 font-bold">
            <BellRing className="size-4 text-rust" /> Phones
          </h2>
          <p className="mt-1 text-sm text-stone">Members by the phone they use the app on.</p>
          <div className="mt-5">
            <RankBars
              rows={a.platforms.map((r) => ({ label: `${PLATFORM[r.platform] ?? r.platform} (${fmt(r.push)} with notifications on)`, count: r.members }))}
              total={devices}
              empty="No phones registered yet."
            />
          </div>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card>
          <h2 className="flex items-center gap-2 font-bold">
            <Newspaper className="size-4 text-rust" /> Feed
          </h2>
          <ul className="mt-3 divide-y divide-line/60 text-sm">
            <Line label="Posts" value={a.content && fmt(a.content.posts)} />
            <Line label="This week" value={a.content && fmt(a.content.posts_week)} />
            <Line label="Likes" value={a.content && fmt(a.content.likes)} />
            <Line label="Comments" value={a.content && fmt(a.content.comments)} />
            <Line label="Stories live now" value={a.content && fmt(a.content.stories_live)} />
            <Line label="Members posting, 30 days" value={a.content && fmt(a.content.posters_month)} />
          </ul>
        </Card>
        <Card>
          <h2 className="flex items-center gap-2 font-bold">
            <MessageCircle className="size-4 text-rust" /> Chats
          </h2>
          <ul className="mt-3 divide-y divide-line/60 text-sm">
            <Line label="Conversations" value={a.chats && fmt(a.chats.threads)} />
            <Line label="Messages" value={a.chats && fmt(a.chats.messages)} />
            <Line label="Messages this week" value={a.chats && fmt(a.chats.messages_week)} />
          </ul>
        </Card>
        <Card>
          <h2 className="flex items-center gap-2 font-bold">
            <Phone className="size-4 text-rust" /> Calls
          </h2>
          <ul className="mt-3 divide-y divide-line/60 text-sm">
            <Line label="Calls" value={a.calls && fmt(a.calls.total)} />
            <Line label="This week" value={a.calls && fmt(a.calls.week)} />
            <Line label="Video" value={a.calls && fmt(a.calls.video)} />
            <Line label="Group huddles" value={a.calls && fmt(a.calls.huddles)} />
            <Line label="Missed" value={a.calls && fmt(a.calls.missed)} />
            <Line label="Average length" value={a.calls && `${fmt(a.calls.avg_minutes)} min`} />
          </ul>
        </Card>
        <Card>
          <h2 className="flex items-center gap-2 font-bold">
            <CalendarDays className="size-4 text-rust" /> Meetings
          </h2>
          <ul className="mt-3 divide-y divide-line/60 text-sm">
            <Line label="Coming up" value={a.meetings && fmt(a.meetings.upcoming)} />
            <Line label="Held" value={a.meetings && fmt(a.meetings.held)} />
            <Line label="Gatherings" value={a.meetings && fmt(a.meetings.gatherings)} />
            <Line label="Cancelled" value={a.meetings && fmt(a.meetings.cancelled)} />
          </ul>
        </Card>
      </div>

      <Card>
        <h2 className="font-bold">Latest app sign-ins</h2>
        {a.recent.length ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-line/60 text-xs uppercase tracking-[0.12em] text-stone">
                <tr>
                  <th className="py-3 pr-4 font-bold">Member</th>
                  <th className="py-3 pr-4 font-bold">Phone</th>
                  <th className="py-3 pr-4 font-bold">Signed in</th>
                  <th className="py-3 font-bold">Last seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/50">
                {a.recent.map((r, i) => (
                  <tr key={`${r.reference}-${i}`}>
                    <td className="py-3 pr-4">
                      <Link href={`/admin/members?q=${encodeURIComponent(r.reference)}`} className="font-semibold hover:underline">
                        {r.name || r.reference}
                      </Link>
                      <span className="block text-xs text-stone">
                        {r.reference}
                        {r.state && ` · ${r.state}`}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-stone">{[PLATFORM[r.platform] ?? r.platform, r.device].filter(Boolean).join(", ") || "Unknown"}</td>
                    <td className="whitespace-nowrap py-3 pr-4 text-stone">{when(r.at)}</td>
                    <td className="whitespace-nowrap py-3 text-stone">{when(r.lastSeen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-sm text-stone">Nobody has signed in to the app yet.</p>
        )}
      </Card>
    </div>
  );
}
