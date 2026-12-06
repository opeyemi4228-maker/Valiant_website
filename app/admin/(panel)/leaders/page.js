import { requireAdmin } from "@/lib/admin/auth";
import { listLeadership } from "@/lib/admin/leaders";
import { stateNames } from "@/lib/geography";
import LeadersManager from "@/components/admin/LeadersManager";
import { PageTitle } from "@/components/admin/ui";

export const metadata = { title: "Leadership" };

export default async function LeadersPage() {
  await requireAdmin("leaders.manage");
  const data = await listLeadership();
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageTitle
        kicker="Administration"
        title="Leadership"
        intro="Appoint the Movement's national leaders here. National Admins then appoint State Coordinators in the app, State Coordinators appoint LGA Coordinators, and LGA Coordinators appoint Ward Captains."
      />
      <LeadersManager seats={data.seats} counts={data.counts} states={stateNames} />
    </div>
  );
}
