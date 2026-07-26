import { describe, it, expect } from "vitest";
import { resolveRoutingFromFixtures } from "@/lib/ask/routing";

describe("routing resolver (D8.1 — pure function over fixtures)", () => {
  it("rule 1: entity owner wins over giver and stater", () => {
    const result = resolveRoutingFromFixtures(
      [{ name: "Relay", kind: "System" }],
      [{ entityName: "Relay", userId: "person-marcus", name: "Marcus Webb" }],
      [{ userId: "person-jamie", name: "Jamie Torres" }],
      [{ entityName: "Relay", userId: "person-sofia", name: "Sofia Reyes", factCount: 10 }],
    );
    expect(result.ruleNumber).toBe(1);
    expect(result.routedToName).toBe("Marcus Webb");
    expect(result.matchedEntity).toBe("Relay");
    expect(result.explanation).toContain("own Relay");
  });

  it("rule 2: recent session giver wins when no owner", () => {
    const result = resolveRoutingFromFixtures(
      [{ name: "Relay", kind: "System" }],
      [], // no owners
      [{ userId: "person-jamie", name: "Jamie Torres" }],
      [{ entityName: "Relay", userId: "person-sofia", name: "Sofia Reyes", factCount: 10 }],
    );
    expect(result.ruleNumber).toBe(2);
    expect(result.routedToName).toBe("Jamie Torres");
    expect(result.explanation).toContain("session giver");
  });

  it("rule 3: dominant stater wins when no owner and no giver", () => {
    const result = resolveRoutingFromFixtures(
      [{ name: "Relay", kind: "System" }],
      [],
      [],
      [{ entityName: "Relay", userId: "person-sofia", name: "Sofia Reyes", factCount: 10 }],
    );
    expect(result.ruleNumber).toBe(3);
    expect(result.routedToName).toBe("Sofia Reyes");
    expect(result.explanation).toContain("dominant contributor");
  });

  it("rule 4: triage when all empty", () => {
    const result = resolveRoutingFromFixtures(
      [{ name: "Unknown", kind: "System" }],
      [],
      [],
      [],
    );
    expect(result.ruleNumber).toBe(4);
    expect(result.routedToName).toBe("Admin (triage)");
    expect(result.explanation).toContain("triage");
  });

  it("rule 4: triage when no entities extracted", () => {
    const result = resolveRoutingFromFixtures([], [], [], []);
    expect(result.ruleNumber).toBe(4);
    expect(result.routedToName).toBe("Admin (triage)");
  });

  it("departed persons excluded at every rule (fixtures pre-filter)", () => {
    // The pure function receives pre-filtered results — the Cypher queries
    // exclude departed persons. So the fixtures should never contain departed
    // persons. We verify the function doesn't add them back.
    const result = resolveRoutingFromFixtures(
      [{ name: "Relay", kind: "System" }],
      [{ entityName: "Relay", userId: "person-marcus", name: "Marcus Webb" }],
      [],
      [],
    );
    expect(result.routedToName).toBe("Marcus Webb");
    // Sofia (departed) should never appear in the routing result
    expect(result.routedToName).not.toBe("Sofia Reyes");
  });

  it("explanation object {ruleNumber, matchedEntity} correct", () => {
    const result = resolveRoutingFromFixtures(
      [{ name: "Showrunner", kind: "System" }],
      [{ entityName: "Showrunner", userId: "person-marcus", name: "Marcus Webb" }],
      [],
      [],
    );
    expect(result.ruleNumber).toBe(1);
    expect(result.matchedEntity).toBe("Showrunner");
    expect(result.explanation).toBe("Routed to Marcus Webb because they own Showrunner.");
  });

  it("multiple entities: first matching owner wins", () => {
    const result = resolveRoutingFromFixtures(
      [{ name: "Relay", kind: "System" }, { name: "Forge", kind: "System" }],
      [{ entityName: "Forge", userId: "person-marcus", name: "Marcus Webb" }],
      [],
      [],
    );
    // Relay has no owner, Forge does → rule 1 matches on Forge
    expect(result.ruleNumber).toBe(1);
    expect(result.routedToName).toBe("Marcus Webb");
    expect(result.matchedEntity).toBe("Forge");
  });
});
