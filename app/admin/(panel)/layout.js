import { requireAdmin } from "@/lib/admin/auth";
import { counts } from "@/lib/admin/data";
import AdminShell from "@/components/admin/AdminShell";

export default async function PanelLayout({ children }) {
  const admin = await requireAdmin();
  const badges = await counts(admin);
  const { sessionHash, ...me } = admin;
  return (
    <AdminShell admin={me} counts={badges}>
      {children}
    </AdminShell>
  );
}
