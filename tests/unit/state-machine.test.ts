import { describe, it, expect } from "vitest";
import { canTransition, transition, isValidStatus, canDismiss } from "@/lib/ask/state-machine";
import type { QuestionStatus } from "@/lib/ask/state-machine";

describe("question state machine (D8.2)", () => {
  it("every legal transition succeeds", () => {
    const legal: Array<[QuestionStatus, QuestionStatus]> = [
      ["open", "queued"],
      ["open", "triage"],
      ["open", "dismissed"],
      ["queued", "asked"],
      ["queued", "triage"],
      ["queued", "dismissed"],
      ["asked", "resolved"],
      ["asked", "dismissed"],
      ["resolved", "delivered"],
      ["resolved", "dismissed"],
      ["delivered", "dismissed"],
      ["triage", "queued"],
      ["triage", "dismissed"],
    ];
    for (const [from, to] of legal) {
      expect(() => transition(from, to)).not.toThrow();
      expect(canTransition(from, to)).toBe(true);
    }
  });

  it("every illegal pair throws (exhaustive matrix)", () => {
    const allStatuses: QuestionStatus[] = ["open", "queued", "asked", "resolved", "delivered", "triage", "dismissed"];
    const legal: Array<[QuestionStatus, QuestionStatus]> = [
      ["open", "queued"], ["open", "triage"], ["open", "dismissed"],
      ["queued", "asked"], ["queued", "triage"], ["queued", "dismissed"],
      ["asked", "resolved"], ["asked", "dismissed"],
      ["resolved", "delivered"], ["resolved", "dismissed"],
      ["delivered", "dismissed"],
      ["triage", "queued"], ["triage", "dismissed"],
    ];
    for (const from of allStatuses) {
      for (const to of allStatuses) {
        const isLegal = legal.some(([f, t]) => f === from && t === to);
        if (isLegal) continue;
        expect(() => transition(from, to)).toThrow();
        expect(canTransition(from, to)).toBe(false);
      }
    }
  });

  it("dismissed reachable from all states via admin", () => {
    const allStates: QuestionStatus[] = ["open", "queued", "asked", "resolved", "delivered", "triage"];
    for (const state of allStates) {
      expect(canDismiss(state)).toBe(true);
      expect(canTransition(state, "dismissed")).toBe(true);
    }
  });

  it("dismissed is terminal (no transitions out)", () => {
    const allStatuses: QuestionStatus[] = ["open", "queued", "asked", "resolved", "delivered", "triage", "dismissed"];
    for (const to of allStatuses) {
      expect(canTransition("dismissed", to)).toBe(false);
    }
  });

  it("isValidStatus recognizes all valid statuses", () => {
    expect(isValidStatus("open")).toBe(true);
    expect(isValidStatus("queued")).toBe(true);
    expect(isValidStatus("asked")).toBe(true);
    expect(isValidStatus("resolved")).toBe(true);
    expect(isValidStatus("delivered")).toBe(true);
    expect(isValidStatus("triage")).toBe(true);
    expect(isValidStatus("dismissed")).toBe(true);
    expect(isValidStatus("invalid")).toBe(false);
  });
});
