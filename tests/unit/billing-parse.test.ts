import { describe, it, expect } from "vitest";
import { parsePlan, parseSubscription } from "@/lib/billing/client";

describe("billing parsers", () => {
  it("parsePlan normalizes snake_case and camelCase", () => {
    const p = parsePlan({ id: "plan-1", name: "Baton Handover", price_cents: 9900, interval: "month", features: ["KT"] });
    expect(p.id).toBe("plan-1");
    expect(p.priceCents).toBe(9900);
    expect(p.features).toEqual(["KT"]);
  });

  it("parseSubscription returns none for empty", () => {
    expect(parseSubscription(null).status).toBe("none");
    expect(parseSubscription({}).status).toBe("none");
  });

  it("parseSubscription reads active subscription", () => {
    const s = parseSubscription({
      status: "active",
      plan_id: "p1",
      plan_name: "Baton Handover",
      current_period_end: "2026-08-01T00:00:00Z",
    });
    expect(s.status).toBe("active");
    expect(s.planId).toBe("p1");
    expect(s.planName).toBe("Baton Handover");
  });
});
