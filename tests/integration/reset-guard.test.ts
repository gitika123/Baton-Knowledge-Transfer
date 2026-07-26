import { describe, it, expect, beforeAll } from "vitest";
import { POST } from "@/app/api/seed/reset/route";
import { NextRequest, NextResponse } from "next/server";
import { _resetConfigCache } from "@/config";

describe("reset guard (config.demo.allowReset)", () => {
  beforeAll(() => {
    _resetConfigCache();
  });

  it("DEMO_ALLOW_RESET=false → /api/seed/reset returns 403", async () => {
    // Save original value
    const original = process.env.DEMO_ALLOW_RESET;
    process.env.DEMO_ALLOW_RESET = "false";
    _resetConfigCache();

    try {
      const req = new NextRequest("http://localhost/api/seed/reset", { method: "POST" });
      const res: NextResponse = await POST(req) as NextResponse;
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toContain("reset disabled");
    } finally {
      process.env.DEMO_ALLOW_RESET = original;
      _resetConfigCache();
    }
  });

  it("DEMO_ALLOW_RESET=true → /api/seed/reset does not return 403 (may return 401 for no session)", async () => {
    const original = process.env.DEMO_ALLOW_RESET;
    process.env.DEMO_ALLOW_RESET = "true";
    _resetConfigCache();

    try {
      const req = new NextRequest("http://localhost/api/seed/reset", { method: "POST" });
      const res: NextResponse = await POST(req) as NextResponse;
      // Should NOT be 403 (might be 401 for no session, which is fine)
      expect(res.status).not.toBe(403);
    } finally {
      process.env.DEMO_ALLOW_RESET = original;
      _resetConfigCache();
    }
  });
});
