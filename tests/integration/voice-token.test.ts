import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { POST as tokenRoute } from "@/app/api/voice/token/route";
import { _resetConfigCache } from "@/config";
import { getConfig } from "@/config";

function makeRequest(token: string): NextRequest {
  return new NextRequest("http://localhost/api/voice/token", {
    method: "POST",
    headers: { cookie: `${SESSION_COOKIE}=${token}` },
  });
}

describe("voice token (D9)", () => {
  let expertToken: string;
  let receiverToken: string;

  beforeAll(async () => {
    _resetConfigCache();
    expertToken = await signSession({ userId: "marcus", role: "expert", email: "marcus@marquee.demo" });
    receiverToken = await signSession({ userId: "jamie", role: "receiver", email: "jamie@marquee.demo" });
  }, 15000);

  it("expert → token with TTL ≤ 10 min", async () => {
    const req = makeRequest(expertToken);
    const res = await tokenRoute(req);
    // 200 if Deepgram is reachable, 503 if not — both are valid (fallback chain)
    if (res.status === 200) {
      const data = await res.json();
      expect(data.token).toBeDefined();
      expect(typeof data.token).toBe("string");
      expect(data.expiresAt).toBeDefined();
      // TTL ≤ 10 min
      const expiresAt = new Date(data.expiresAt);
      const ttlMs = expiresAt.getTime() - Date.now();
      expect(ttlMs).toBeLessThanOrEqual(10 * 60 * 1000);
      expect(ttlMs).toBeGreaterThan(0);
    } else {
      // 503 is acceptable — Deepgram may be unreachable in CI
      expect(res.status).toBe(503);
    }
  }, 30000);

  it("receiver role → 403", async () => {
    const req = makeRequest(receiverToken);
    const res = await tokenRoute(req);
    expect(res.status).toBe(403);
  }, 15000);

  it("response never contains the master key", async () => {
    const req = makeRequest(expertToken);
    const res = await tokenRoute(req);
    const text = await res.text();
    const config = getConfig();
    const masterKey = config.deepgram.apiKey;
    // The master key must NEVER appear in the response body
    expect(text).not.toContain(masterKey);
  }, 15000);

  it("unauthenticated → 401", async () => {
    const req = new NextRequest("http://localhost/api/voice/token", { method: "POST" });
    const res = await tokenRoute(req);
    expect(res.status).toBe(401);
  }, 15000);
});
