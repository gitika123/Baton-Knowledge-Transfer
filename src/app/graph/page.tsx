import { getCurrentProfile, portalForRole } from "@/lib/auth/server";
import { redirect } from "next/navigation";
import GraphExplorerClient from "./GraphExplorerClient";

export const dynamic = "force-dynamic";

export default async function GraphExplorerPage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/");
  return <GraphExplorerClient profileName={profile.name} homeHref={portalForRole(profile.role)} />;
}
