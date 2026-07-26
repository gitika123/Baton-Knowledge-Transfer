import { describe, it, expect } from "vitest";
import {
  transition,
  canTransition,
  isValidStatus,
  isValidKind,
  type SessionStatus,
} from "@/lib/interview/session-machine";

describe("session state machine (D6.5)", () => {
  it("scheduled → active is legal", () => {
    expect(canTransition("scheduled", "active")).toBe(true);
    expect(transition("scheduled", "active")).toBe("active");
  });

  it("active → processed is legal", () => {
    expect(canTransition("active", "processed")).toBe(true);
    expect(transition("active", "processed")).toBe("processed");
  });

  it("processed → active is illegal and throws", () => {
    expect(canTransition("processed", "active")).toBe(false);
    expect(() => transition("processed", "active")).toThrow(/Illegal session state transition/);
  });

  it("double-start (active → active) is illegal and throws", () => {
    expect(canTransition("active", "active")).toBe(false);
    expect(() => transition("active", "active")).toThrow(/Illegal session state transition/);
  });

  it("end-before-start (scheduled → processed) is illegal and throws", () => {
    expect(canTransition("scheduled", "processed")).toBe(false);
    expect(() => transition("scheduled", "processed")).toThrow(/Illegal session state transition/);
  });

  it("scheduled → processed (skip active) is illegal", () => {
    expect(canTransition("scheduled", "processed")).toBe(false);
  });

  it("processed has no legal transitions", () => {
    const statuses: SessionStatus[] = ["scheduled", "active", "processed"];
    for (const s of statuses) {
      expect(canTransition("processed", s)).toBe(false);
    }
  });

  it("isValidStatus validates correct statuses", () => {
    expect(isValidStatus("scheduled")).toBe(true);
    expect(isValidStatus("active")).toBe(true);
    expect(isValidStatus("processed")).toBe(true);
    expect(isValidStatus("foo")).toBe(false);
    expect(isValidStatus("")).toBe(false);
  });

  it("isValidKind validates correct kinds", () => {
    expect(isValidKind("legacy")).toBe(true);
    expect(isValidKind("live")).toBe(true);
    expect(isValidKind("digest")).toBe(true);
    expect(isValidKind("foo")).toBe(false);
  });
});
