import { describe, it, expect } from "vitest";
import { mapGraphPayload } from "@/lib/graph/payload";

describe("mapGraphPayload (Cypher → API shape mapper)", () => {
  it("maps nodes with label, kind, degree, createdAt", () => {
    const result = mapGraphPayload(
      [
        { id: "n1", name: "Relay", text: null, filename: null, kind: "System", degree: 5, createdAt: "2026-01-01T00:00:00Z" },
        { id: "n2", name: null, text: "Relay is fast", filename: null, kind: "Fact", degree: 2, createdAt: null },
        { id: "n3", name: null, text: null, filename: "doc.md", kind: "Document", degree: 3, createdAt: "2026-01-02T00:00:00Z" },
      ],
      [],
    );
    expect(result.nodes).toHaveLength(3);
    expect(result.nodes[0]).toEqual({
      id: "n1", label: "Relay", kind: "System", degree: 5, createdAt: "2026-01-01T00:00:00Z",
    });
    expect(result.nodes[1].label).toBe("Relay is fast");
    expect(result.nodes[2].label).toBe("doc.md");
  });

  it("deduplicates links (same source+target+type appears once)", () => {
    const result = mapGraphPayload([], [
      { source: "a", target: "b", type: "OWNS" },
      { source: "a", target: "b", type: "OWNS" },
      { source: "a", target: "b", type: "CONCERNS" },
      { source: "a", target: "c", type: "OWNS" },
    ]);
    expect(result.links).toHaveLength(3);
  });

  it("degree math: degree from Cypher count is preserved", () => {
    const result = mapGraphPayload(
      [{ id: "n1", name: "X", text: null, filename: null, kind: "System", degree: 10, createdAt: null }],
      [],
    );
    expect(result.nodes[0].degree).toBe(10);
  });

  it("createdAt ISO passthrough", () => {
    const iso = "2026-07-06T14:00:00.000Z";
    const result = mapGraphPayload(
      [{ id: "n1", name: "X", text: null, filename: null, kind: "Fact", degree: 1, createdAt: iso }],
      [],
    );
    expect(result.nodes[0].createdAt).toBe(iso);
  });

  it("empty input → empty output", () => {
    const result = mapGraphPayload([], []);
    expect(result.nodes).toHaveLength(0);
    expect(result.links).toHaveLength(0);
  });
});
