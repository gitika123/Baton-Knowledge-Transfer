import { describe, it, expect } from "vitest";
import { computeDaysLeft } from "@/lib/dashboard/countdown";

describe("countdown (D11)", () => {
  it("24 days left → '24 days left', active", () => {
    const now = new Date("2026-07-06T12:00:00Z");
    const departure = new Date("2026-07-30T12:00:00Z").toISOString();
    const result = computeDaysLeft(departure, now);
    expect(result.daysLeft).toBe(24);
    expect(result.label).toBe("24 days left");
    expect(result.status).toBe("active");
  });

  it("1 day left → '1 day left', departing", () => {
    const now = new Date("2026-07-06T12:00:00Z");
    const departure = new Date("2026-07-07T12:00:00Z").toISOString();
    const result = computeDaysLeft(departure, now);
    expect(result.daysLeft).toBe(1);
    expect(result.label).toBe("1 day left");
    expect(result.status).toBe("departing");
  });

  it("0 days left (same day) → 'Departs today', departing", () => {
    const now = new Date("2026-07-06T12:00:00Z");
    const departure = new Date("2026-07-06T18:00:00Z").toISOString();
    const result = computeDaysLeft(departure, now);
    expect(result.daysLeft).toBe(0);
    expect(result.label).toBe("Departs today");
    expect(result.status).toBe("departing");
  });

  it("past date → 'Departed', departed", () => {
    const now = new Date("2026-07-06T12:00:00Z");
    const departure = new Date("2026-07-01T12:00:00Z").toISOString();
    const result = computeDaysLeft(departure, now);
    expect(result.daysLeft).toBe(0);
    expect(result.label).toBe("Departed");
    expect(result.status).toBe("departed");
  });

  it("null departure_date → 'Active', active", () => {
    const result = computeDaysLeft(null);
    expect(result.daysLeft).toBe(0);
    expect(result.label).toBe("Active");
    expect(result.status).toBe("active");
  });

  it("7 days left → '7 days left', departing (boundary)", () => {
    const now = new Date("2026-07-06T12:00:00Z");
    const departure = new Date("2026-07-13T12:00:00Z").toISOString();
    const result = computeDaysLeft(departure, now);
    expect(result.daysLeft).toBe(7);
    expect(result.label).toBe("7 days left");
    expect(result.status).toBe("departing");
  });

  it("8 days left → '8 days left', active (boundary)", () => {
    const now = new Date("2026-07-06T12:00:00Z");
    const departure = new Date("2026-07-14T12:00:00Z").toISOString();
    const result = computeDaysLeft(departure, now);
    expect(result.daysLeft).toBe(8);
    expect(result.label).toBe("8 days left");
    expect(result.status).toBe("active");
  });
});
