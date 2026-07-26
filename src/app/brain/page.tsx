import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/lib/auth/server";
import { PortalShell } from "@/components/PortalShell";
import BrainClient from "./BrainClient";

export const dynamic = "force-dynamic";

export default async function BrainPortal() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/");

  return (
    <PortalShell
      title="Baton's Brain"
      subtitle="Institutional memory — powered by Butterbase Substrate."
      profile={profile}
    >
      <BrainClient />
    </PortalShell>
  );
}
