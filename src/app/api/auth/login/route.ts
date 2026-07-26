import { NextResponse } from "next/server";
import { getAppData } from "@/lib/appdata/port";
import { signSession, SESSION_COOKIE, cookieOptions } from "@/lib/auth/session";
import { getConfig } from "@/config";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  let body: { email?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const email = (body.email ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  if (!email || !password) {
    return NextResponse.json({ error: "email and password required" }, { status: 400 });
  }

  const cfg = getConfig();

  if (cfg.auth.backend === "butterbase") {
    if (!cfg.auth.butterbase) {
      return NextResponse.json({ error: "AUTH_BACKEND=butterbase requires BUTTERBASE_API_URL/APP_ID" }, { status: 500 });
    }
    const { apiUrl, appId } = cfg.auth.butterbase;
    const loginRes = await fetch(`${new URL(apiUrl).origin}/auth/${appId}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!loginRes.ok) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }
    const data = (await loginRes.json()) as { access_token: string; expires_in: number };

    const appdata = await getAppData();
    const profile = await appdata.getProfileByEmail(email);
    if (!profile) {
      return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    }

    const res = NextResponse.json({ profile });
    res.cookies.set(SESSION_COOKIE, data.access_token, { ...cookieOptions(), maxAge: data.expires_in });
    return res;
  }

  if (password !== cfg.demo.sharedPassword) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const appdata = await getAppData();
  const profile = await appdata.getProfileByEmail(email);
  if (!profile) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const token = await signSession({ userId: profile.user_id, email: profile.email, role: profile.role });
  const res = NextResponse.json({ profile });
  res.cookies.set(SESSION_COOKIE, token, cookieOptions());
  return res;
}
