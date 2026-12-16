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
        intro="Appoint the Movement's national leaders here. Every level has a Coordinator, a Secretary and a Finance Director. In the app, the National Coordinator appoints anyone; each Coordinator appoints their own Secretary and Finance Director and every seat below them, down to the polling units."
      />
      <LeadersManager seats={data.seats} counts={data.counts} states={stateNames} />
    </div>
  );
}
