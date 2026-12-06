import { redirect } from "next/navigation";
import { currentAdmin } from "@/lib/admin/auth";
import WelcomeForm from "@/components/admin/WelcomeForm";

export const metadata = { title: "Choose your password" };

export default async function WelcomePage() {
  const admin = await currentAdmin();
  if (!admin) redirect("/admin/login");
  if (!admin.mustChangePassword) redirect("/admin");
  return <WelcomeForm name={admin.name.split(" ")[0]} email={admin.email} />;
}
