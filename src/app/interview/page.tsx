import { redirect } from "next/navigation";
import { getCurrentProfile, portalForRole } from "@/lib/auth/server";
import { PortalShell } from "@/components/PortalShell";
import { InterviewClient } from "./InterviewClient";

export default async function InterviewPortal() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/");
  if (profile.role !== "expert") redirect(portalForRole(profile.role));
  const daysLeft = profile.departure_date
    ? Math.max(0, Math.ceil((new Date(profile.departure_date).getTime() - Date.now()) / 86400000))
    : null;
  return (
    <PortalShell
      title="Interview Room"
      subtitle={daysLeft !== null ? `${daysLeft} days until your last day — let's capture what matters.` : "Your KT sessions."}
      profile={profile}
    >
      <InterviewClient profile={profile} daysLeft={daysLeft} />
    </PortalShell>
  );
}
