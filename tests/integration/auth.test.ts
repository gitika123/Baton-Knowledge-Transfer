import { describe, it, expect, beforeEach } from "vitest";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { getAppData, _resetAppData } from "@/lib/appdata/port";
import { verifySession } from "@/lib/auth/session";
import { getProfileFromRequest } from "@/lib/auth/request";
import { tempSqlitePath } from "../helpers/setup";

const ACCOUNTS = [
  { email: "admin@marquee.demo", role: "admin" },
  { email: "marcus@marquee.demo", role: "expert" },
  { email: "jamie@marquee.demo", role: "receiver" },
  { email: "alex@marquee.demo", role: "receiver" },
];

function jsonReq(body: unknown): Request {
  return new Request("http://localhost/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function sharedPassword(): Promise<string> {
  const { getConfig } = await import("@/config");
  return getConfig().demo.sharedPassword;
}

describe("auth integration", () => {
  beforeEach(() => {
    _resetAppData();
    process.env.APPDATA_SQLITE_PATH = tempSqlitePath();
  });

  it("correct password → session cookie + profile with correct role for all 4 accounts", async () => {
    const pw = await sharedPassword();
    for (const acct of ACCOUNTS) {
      const res = await loginPost(jsonReq({ email: acct.email, password: pw }));
      expect(res.status).toBe(200);
      const setCookie = res.headers.get("set-cookie");
      expect(setCookie).toContain("baton_session=");
      const body = (await res.json()) as { profile: { role: string; email: string } };
      expect(body.profile.role).toBe(acct.role);
      expect(body.profile.email).toBe(acct.email);
      // cookie token verifies and carries the role
      const token = (setCookie?.match(/baton_session=([^;]+)/) ?? [])[1];
      const payload = await verifySession(token);
      expect(payload?.role).toBe(acct.role);
    }
  });

  it("wrong password → 401 and no session cookie", async () => {
    const res = await loginPost(jsonReq({ email: "marcus@marquee.demo", password: "wrong-password" }));
    expect(res.status).toBe(401);
    const setCookie = res.headers.get("set-cookie");
    expect(setCookie).toBe(null);
  });

  it("unknown email → 401", async () => {
    const pw = await sharedPassword();
    const res = await loginPost(jsonReq({ email: "nobody@marquee.demo", password: pw }));
    expect(res.status).toBe(401);
  });

  it("no session → /api/auth/me returns null profile (portal auth gate)", async () => {
    // ensure appdata is initialized so me route can read profiles
    await getAppData();
    const res = await meGet(new Request("http://localhost/api/auth/me"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { profile: unknown };
    expect(body.profile).toBe(null);
  });

  it("getProfileFromRequest returns null without a session cookie", async () => {
    await getAppData();
    const profile = await getProfileFromRequest(new Request("http://localhost/api/auth/me"));
    expect(profile).toBe(null);
  });

  it("seeded profiles are present and Marcus has a departure date 24 days out", async () => {
    const appdata = await getAppData();
    const profiles = await appdata.listProfiles();
    expect(profiles.length).toBe(4);
    const marcus = await appdata.getProfileByEmail("marcus@marquee.demo");
    expect(marcus?.role).toBe("expert");
    expect(marcus?.departure_date).toBeTruthy();
    const days = Math.round((new Date(marcus!.departure_date!).getTime() - Date.now()) / 86400000);
    expect(days).toBeGreaterThanOrEqual(23);
    expect(days).toBeLessThanOrEqual(25);
  });
});
