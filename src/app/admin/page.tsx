import { redirect } from "next/navigation";
import { getCurrentProfile, portalForRole } from "@/lib/auth/server";
import { PortalShell } from "@/components/PortalShell";
import AdminDashboardClient from "./AdminDashboardClient";

export const dynamic = "force-dynamic";

export default async function AdminPortal() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/");
  if (profile.role !== "admin") redirect(portalForRole(profile.role));

  return (
    <PortalShell
      title="Admin Dashboard"
      subtitle="People, sessions, and knowledge coverage for Marquee."
      profile={profile}
    >
      <AdminDashboardClient />
    </PortalShell>
  );
}
