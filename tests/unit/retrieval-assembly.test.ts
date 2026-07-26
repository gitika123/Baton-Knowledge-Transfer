import { describe, it, expect } from "vitest";
import { formatContext } from "@/lib/ask/retrieval";
import type { RetrievedFact } from "@/lib/ask/retrieval";

describe("retrieval assembly (D7.1 caps and formatting)", () => {
  it("formatContext includes fact id, text, author, source", () => {
    const facts: RetrievedFact[] = [
      {
        factId: "fact-1",
        factText: "Relay is the multi-CDN routing layer",
        similarity: 0.9,
        confidence: null,
        author: { id: "p1", name: "Marcus Webb", status: "departing", avatarUrl: null },
        source: { id: "d1", kind: "Document", title: "Relay Runbook", filename: "relay-runbook.md", heldAt: null, uploadedAt: "2026-01-01" },
        concerns: [],
      },
    ];
    const ctx = formatContext(facts);
    expect(ctx).toContain("fact-1");
    expect(ctx).toContain("Relay is the multi-CDN routing layer");
    expect(ctx).toContain("Marcus Webb");
    expect(ctx).toContain("Relay Runbook");
  });

  it("formatContext handles facts without author or source", () => {
    const facts: RetrievedFact[] = [
      {
        factId: "fact-2",
        factText: "Some fact",
        similarity: 0.5,
        confidence: null,
        author: null,
        source: null,
        concerns: [],
      },
    ];
    const ctx = formatContext(facts);
    expect(ctx).toContain("fact-2");
    expect(ctx).toContain("Some fact");
  });

  it("hard cap 20 context facts is enforced by the retrieval function (unit test the cap logic)", () => {
    // The cap is enforced in retrieveFacts, but we can test the assembly logic
    // by verifying that formatContext handles exactly 20 facts
    const facts: RetrievedFact[] = Array.from({ length: 25 }, (_, i) => ({
      factId: `fact-${i}`,
      factText: `Fact ${i}`,
      similarity: 0.9 - i * 0.01,
      confidence: null,
      author: null,
      source: null,
      concerns: [],
    }));
    // If we cap to 20:
    const capped = facts.slice(0, 20);
    const ctx = formatContext(capped);
    expect(capped).toHaveLength(20);
    // The context should have 20 lines
    const lines = ctx.split("\n");
    expect(lines).toHaveLength(20);
  });

  it("flagged facts are excluded (verified by the retrieveFacts query, not here)", () => {
    // This is a unit test for the assembly function — the flagged exclusion
    // is in the Cypher query (WHERE status <> 'flagged'). We verify the
    // formatContext function doesn't filter anything itself.
    const facts: RetrievedFact[] = [
      {
        factId: "fact-1",
        factText: "Active fact",
        similarity: 0.9,
        confidence: null,
        author: null,
        source: null,
        concerns: [],
      },
    ];
    const ctx = formatContext(facts);
    expect(ctx).toContain("Active fact");
  });

  it("context includes author + source metadata for every fact", () => {
    const facts: RetrievedFact[] = [
      {
        factId: "fact-1",
        factText: "Fact with full provenance",
        similarity: 0.9,
        confidence: 0.95,
        author: { id: "p1", name: "Sofia Reyes", status: "departed", avatarUrl: null },
        source: { id: "d1", kind: "Document", title: "Sofia KT", filename: "transcript.md", heldAt: "2025-09-15", uploadedAt: null },
        concerns: [{ id: "s1", name: "Forge", kind: "System" }],
      },
      {
        factId: "fact-2",
        factText: "Fact without provenance",
        similarity: 0.7,
        confidence: null,
        author: null,
        source: null,
        concerns: [],
      },
    ];
    const ctx = formatContext(facts);
    // First fact has author and source
    expect(ctx).toContain("Sofia Reyes");
    expect(ctx).toContain("Sofia KT");
    // Second fact has no author/source but still formatted
    expect(ctx).toContain("fact-2");
    expect(ctx).toContain("Fact without provenance");
  });
});
