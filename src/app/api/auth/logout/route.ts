import { NextResponse } from "next/server";
import { SESSION_COOKIE, cookieOptions } from "@/lib/auth/session";
import { parseCookie } from "@/lib/auth/request";
import { getConfig } from "@/config";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  const cfg = getConfig();
  if (cfg.auth.backend === "butterbase" && cfg.auth.butterbase) {
    // Best-effort refresh-token revocation — never block clearing the cookie on this.
    const token = parseCookie(req.headers.get("cookie") ?? "", SESSION_COOKIE);
    if (token) {
      const { apiUrl, appId } = cfg.auth.butterbase;
      fetch(`${new URL(apiUrl).origin}/auth/${appId}/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { ...cookieOptions(), maxAge: 0 });
  return res;
}
