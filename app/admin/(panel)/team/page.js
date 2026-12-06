import { requireAdmin } from "@/lib/admin/auth";
import { listAdmins } from "@/lib/admin/data";
import { stateNames } from "@/lib/geography";
import TeamManager from "@/components/admin/TeamManager";
import { PageTitle } from "@/components/admin/ui";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const admin = await requireAdmin("team.manage");
  const team = await listAdmins();
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageTitle
        kicker="Administration"
        title="Team"
        intro="Everyone who can sign in to this dashboard. State coordinators see and verify members in their own state only."
      />
      <TeamManager team={team} meId={admin.id} states={stateNames} />
    </div>
  );
}
