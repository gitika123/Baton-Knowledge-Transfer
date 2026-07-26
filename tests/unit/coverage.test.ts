import { describe, it, expect } from "vitest";
import { computeCoveragePercent, assembleCoverage } from "@/lib/dashboard/coverage";

describe("coverage (D11)", () => {
  it("zero-gap project → 100% not NaN", () => {
    expect(computeCoveragePercent(0, 0)).toBe(100);
    expect(Number.isNaN(computeCoveragePercent(0, 0))).toBe(false);
  });

  it("all gaps filled → 100%", () => {
    expect(computeCoveragePercent(10, 10)).toBe(100);
  });

  it("no gaps filled → 0%", () => {
    expect(computeCoveragePercent(0, 10)).toBe(0);
  });

  it("half gaps filled → 50%", () => {
    expect(computeCoveragePercent(5, 10)).toBe(50);
  });

  it("recompute after fill — 3/10 → 5/10 = 50%", () => {
    const before = computeCoveragePercent(3, 10);
    expect(before).toBe(30);
    const after = computeCoveragePercent(5, 10);
    expect(after).toBe(50);
  });

  it("assembleCoverage returns full object", () => {
    const result = assembleCoverage("video-delivery", "Video Delivery", 7, 10);
    expect(result.projectKey).toBe("video-delivery");
    expect(result.projectName).toBe("Video Delivery");
    expect(result.totalGaps).toBe(10);
    expect(result.filledGaps).toBe(7);
    expect(result.coveragePercent).toBe(70);
  });

  it("rounds to nearest integer", () => {
    expect(computeCoveragePercent(1, 3)).toBe(33);
    expect(computeCoveragePercent(2, 3)).toBe(67);
  });
});
