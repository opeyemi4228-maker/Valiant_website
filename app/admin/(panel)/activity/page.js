import { History } from "lucide-react";
import { requireAdmin } from "@/lib/admin/auth";
import { listActivity } from "@/lib/admin/data";
import { EmptyState, PageTitle, when } from "@/components/admin/ui";

export const metadata = { title: "Activity" };

const LABELS = {
  signin: "Signed in",
  signout: "Signed out",
  "signin.failed": "Failed sign-in attempt",
  "signin.blocked_inactive": "Sign-in refused: account deactivated",
  "password.chosen": "Chose their password",
  "password.changed": "Changed their password",
  "session.revoked": "Signed out another device",
  "member.verified": "Verified member",
  "member.rejected": "Rejected member",
  "member.pending": "Moved member back to pending",
  "message.handled": "Marked a message handled",
  "message.reopened": "Reopened a message",
  "team.invited": "Added to the team",
  "team.role_changed": "Changed the role of",
  "team.deactivated": "Deactivated",
  "team.reactivated": "Reactivated",
  "team.password_reset": "Reset the password of",
  "export.members": "Exported members",
  "export.messages": "Exported messages",
  "export.choirs": "Exported choir entries",
  "admin.created_by_script": "Super admin created from the command line:",
  "admin.reset_by_script": "Super admin reset from the command line:",
};

function describe(e) {
  const d = e.detail ?? {};
  if (e.action.startsWith("export.")) return d.rows !== undefined ? `${d.rows} rows` : null;
  if (e.action === "team.role_changed") return `${d.from} → ${d.to}${d.state ? ` (${d.state})` : ""}`;
  if (e.action === "team.invited") return `${d.role}${d.state ? ` (${d.state})` : ""}`;
  if (d.note) return `“${d.note}”`;
  return null;
}

export default async function ActivityPage() {
  await requireAdmin("audit.view");
  const events = await listActivity(300);
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageTitle kicker="Administration" title="Activity" intro="The last 300 things done in this dashboard, and by whom." />
      {events.length ? (
        <ol className="overflow-hidden rounded-[1.5rem] bg-white ring-1 ring-line/60">
          {events.map((e) => {
            const extra = describe(e);
            const warn = e.action.startsWith("signin.") || e.action === "team.deactivated" || e.action === "member.rejected";
            return (
              <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line/40 px-5 py-3.5 text-sm last:border-0">
                <span className="w-40 shrink-0 tabular-nums text-stone">{when(e.at)}</span>
                <span className="min-w-0 flex-1">
                  <strong>{e.who}</strong> <span className={warn ? "text-flame" : "text-ink/80"}>{(LABELS[e.action] ?? e.action).toLowerCase()}</span>
                  {e.target && <span className="font-semibold"> {e.target}</span>}
                  {extra && <span className="text-stone"> · {extra}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <EmptyState Icon={History} title="Nothing yet" body="Sign-ins, verifications, exports and team changes are recorded here." />
      )}
    </div>
  );
}
