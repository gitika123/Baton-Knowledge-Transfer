import { redirect } from "next/navigation";
import { getCurrentProfile, portalForRole } from "@/lib/auth/server";
import { PortalShell } from "@/components/PortalShell";
import AskClient from "./AskClient";

export const dynamic = "force-dynamic";

export default async function AskPortal() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/");
  if (profile.role !== "receiver") redirect(portalForRole(profile.role));
  return (
    <PortalShell
      title="Ask Baton"
      subtitle="Every answer traced to who said it and when — or routed straight to the person who knows."
      profile={profile}
    >
      <AskClient />
    </PortalShell>
  );
}
