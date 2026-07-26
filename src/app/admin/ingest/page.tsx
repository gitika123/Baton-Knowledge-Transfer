import { getCurrentProfile } from "@/lib/auth/server";
import { redirect } from "next/navigation";
import IngestClient from "./IngestClient";

export const dynamic = "force-dynamic";

export default async function IngestPage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/");
  if (profile.role !== "admin") redirect("/ask");

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <IngestClient />
    </div>
  );
}
