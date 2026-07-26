import { cookies } from "next/headers";
import { verifySession, SESSION_COOKIE } from "./session";
import { getAppData, type Profile } from "@/lib/appdata/port";

/** Returns the current profile for a server component, or null. */
export async function getCurrentProfile(): Promise<Profile | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const payload = await verifySession(token);
  if (!payload) return null;
  const appdata = await getAppData();
  return appdata.getProfileById(payload.userId);
}

export function portalForRole(role: Profile["role"]): string {
  if (role === "admin") return "/admin";
  if (role === "expert") return "/interview";
  return "/ask";
}
