import { Download } from "lucide-react";
import { requireAdmin } from "@/lib/admin/auth";
import { listMembers, memberStates, PAGE_SIZE } from "@/lib/admin/data";
import { can } from "@/lib/admin/roles";
import MembersTable from "@/components/admin/MembersTable";
import { ButtonLink, fmt, PageTitle } from "@/components/admin/ui";

export const metadata = { title: "Members" };

const one = (v) => (typeof v === "string" ? v : "");

export default async function MembersPage({ searchParams }) {
  const admin = await requireAdmin("members.view");
  const sp = await searchParams;
  const filters = { q: one(sp.q), state: one(sp.state), status: one(sp.status), nin: one(sp.nin) };
  const page = Math.max(0, Number.parseInt(one(sp.page), 10) - 1 || 0);

  const [{ rows, total }, states] = await Promise.all([listMembers(admin, filters, { page }), memberStates(admin)]);
  const exportQuery = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();

  return (
    <div className="mx-auto max-w-[90rem] space-y-6">
      <PageTitle
        kicker={admin.role === "coordinator" ? `${admin.state} chapter` : "Directory"}
        title="Members"
        intro={`${fmt(total)} ${total === 1 ? "member matches" : "members match"}${Object.values(filters).some(Boolean) ? " these filters" : ""}.`}
      >
        <ButtonLink href={`/admin/export/members${exportQuery ? `?${exportQuery}` : ""}`} primary>
          <Download className="size-4" /> Export {Object.values(filters).some(Boolean) ? "these" : "all"} as CSV
        </ButtonLink>
      </PageTitle>
      <MembersTable
        rows={rows}
        total={total}
        page={page}
        pageSize={PAGE_SIZE}
        filters={filters}
        states={admin.role === "coordinator" ? null : states}
        canReview={can(admin, "members.review")}
      />
    </div>
  );
}
