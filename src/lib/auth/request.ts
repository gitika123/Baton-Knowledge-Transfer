import { verifySession, SESSION_COOKIE, type SessionPayload } from "./session";
import { getAppData, type Profile } from "@/lib/appdata/port";

/** Read the session payload from a Request's Cookie header (route-handler path). */
export async function readSession(req: Request): Promise<SessionPayload | null> {
  const cookieHeader = req.headers.get("cookie") ?? "";
  const token = parseCookie(cookieHeader, SESSION_COOKIE);
  return verifySession(token);
}

/** Resolve the current profile from a Request's session cookie (route-handler path). */
export async function getProfileFromRequest(req: Request): Promise<Profile | null> {
  const payload = await readSession(req);
  if (!payload) return null;
  const appdata = await getAppData();
  return appdata.getProfileById(payload.userId);
}

export function parseCookie(header: string, name: string): string | null {
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}
