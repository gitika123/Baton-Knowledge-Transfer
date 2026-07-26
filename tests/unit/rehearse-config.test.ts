import { describe, it, expect } from "vitest";
import { ACTS, parseActBoundaries, getLatencyBudgetTable, TOTAL_BUDGET_SECONDS } from "@/lib/rehearse/config";

describe("rehearse config (D15 M8)", () => {
  it("parseActBoundaries returns 4 acts", () => {
    const acts = parseActBoundaries();
    expect(acts.length).toBe(4);
    expect(acts[0].id).toBe(1);
    expect(acts[1].id).toBe(2);
    expect(acts[2].id).toBe(3);
    expect(acts[3].id).toBe(4);
  });

  it("act names match the demo script", () => {
    const acts = parseActBoundaries();
    expect(acts[0].name).toContain("Live-drop");
    expect(acts[1].name).toContain("contradiction");
    expect(acts[2].name).toContain("refusal");
    expect(acts[3].name).toContain("resolution");
  });

  it("latency budget table matches demo script constants", () => {
    const table = getLatencyBudgetTable();
    expect(table.length).toBe(4);
    expect(table[0].budget).toBe("45s");
    expect(table[1].budget).toBe("90s");
    expect(table[2].budget).toBe("60s");
    expect(table[3].budget).toBe("75s");
  });

  it("total budget = 270s (45+90+60+75)", () => {
    expect(TOTAL_BUDGET_SECONDS).toBe(270);
  });

  it("every act has a positive budget", () => {
    for (const act of ACTS) {
      expect(act.budgetSeconds).toBeGreaterThan(0);
    }
  });

  it("every act pauses at boundary", () => {
    for (const act of ACTS) {
      expect(act.pauseAtBoundary).toBe(true);
    }
  });

  it("every act has a description", () => {
    for (const act of ACTS) {
      expect(act.description.length).toBeGreaterThan(10);
    }
  });
});
