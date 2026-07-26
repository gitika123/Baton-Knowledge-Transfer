import { describe, it, expect } from "vitest";
import { dedupeDecide, normalizeEntityName, primaryConcern } from "@/lib/ingest/dedupe";

describe("dedupeDecide (pure decision function)", () => {
  it("sim 0.93 + same primary target → merge", () => {
    const decision = dedupeDecide({
      similarity: 0.93,
      threshold: 0.92,
      candidatePrimaryConcern: "relay",
      existingPrimaryConcern: "relay",
      existingFactId: "fact-1",
      existingExtractedFrom: ["doc-a"],
      newSourceDocId: "doc-b",
    });
    expect(decision.action).toBe("merge");
    if (decision.action === "merge") {
      expect(decision.keepFactId).toBe("fact-1");
      expect(decision.appendedSource).toBe("doc-b");
    }
  });

  it("sim 0.93 + different target → keep both", () => {
    const decision = dedupeDecide({
      similarity: 0.93,
      threshold: 0.92,
      candidatePrimaryConcern: "relay",
      existingPrimaryConcern: "forge",
      existingFactId: "fact-1",
      existingExtractedFrom: ["doc-a"],
      newSourceDocId: "doc-b",
    });
    expect(decision.action).toBe("keep");
  });

  it("sim 0.91 + same target → keep both", () => {
    const decision = dedupeDecide({
      similarity: 0.91,
      threshold: 0.92,
      candidatePrimaryConcern: "relay",
      existingPrimaryConcern: "relay",
      existingFactId: "fact-1",
      existingExtractedFrom: ["doc-a"],
      newSourceDocId: "doc-b",
    });
    expect(decision.action).toBe("keep");
  });

  it("merge output preserves earlier fact id and appends source", () => {
    const decision = dedupeDecide({
      similarity: 0.95,
      threshold: 0.92,
      candidatePrimaryConcern: "showrunner",
      existingPrimaryConcern: "showrunner",
      existingFactId: "fact-earlier",
      existingExtractedFrom: ["doc-old"],
      newSourceDocId: "doc-new",
    });
    expect(decision.action).toBe("merge");
    if (decision.action === "merge") {
      expect(decision.keepFactId).toBe("fact-earlier");
      expect(decision.appendedSource).toBe("doc-new");
    }
  });

  it("exactly at threshold (0.92) → merge with same target", () => {
    const decision = dedupeDecide({
      similarity: 0.92,
      threshold: 0.92,
      candidatePrimaryConcern: "relay",
      existingPrimaryConcern: "relay",
      existingFactId: "fact-1",
      existingExtractedFrom: [],
      newSourceDocId: "doc-b",
    });
    expect(decision.action).toBe("merge");
  });

  it("normalizeEntityName: lowercase, trim, collapse whitespace", () => {
    expect(normalizeEntityName("  Relay  ")).toBe("relay");
    expect(normalizeEntityName("Marcus   Webb")).toBe("marcus webb");
    expect(normalizeEntityName("FORGE")).toBe("forge");
  });

  it("primaryConcern: first concern's normalized name", () => {
    expect(primaryConcern([{ name: "Relay", kind: "System" }])).toBe("relay");
    expect(primaryConcern([{ name: "Marcus Webb", kind: "Person" }, { name: "Relay", kind: "System" }])).toBe("marcus webb");
    expect(primaryConcern([])).toBe("");
  });
});
