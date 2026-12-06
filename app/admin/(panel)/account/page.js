import { requireAdmin } from "@/lib/admin/auth";
import { listSessions } from "@/lib/admin/data";
import { ROLES } from "@/lib/admin/roles";
import AccountForms from "@/components/admin/AccountForms";
import { Card, PageTitle } from "@/components/admin/ui";

export const metadata = { title: "Your account" };

export default async function AccountPage() {
  const admin = await requireAdmin();
  const sessions = await listSessions(admin.id);
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageTitle kicker="Settings" title="Your account" />
      <Card>
        <dl className="grid gap-5 sm:grid-cols-3">
          <div>
            <dt className="text-xs font-bold uppercase tracking-[0.12em] text-stone">Name</dt>
            <dd className="mt-1 font-semibold">{admin.name}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-[0.12em] text-stone">Email</dt>
            <dd className="mt-1 truncate font-semibold">{admin.email}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-[0.12em] text-stone">Role</dt>
            <dd className="mt-1 font-semibold">
              {ROLES[admin.role].label}
              {admin.state && ` · ${admin.state}`}
            </dd>
          </div>
        </dl>
        <p className="mt-5 text-sm text-stone">To change your name, email or role, ask a Super admin.</p>
      </Card>
      <AccountForms
        email={admin.email}
        sessions={sessions.map(({ hash, ...s }) => ({ ...s, id: hash, current: hash === admin.sessionHash }))}
      />
    </div>
  );
}
