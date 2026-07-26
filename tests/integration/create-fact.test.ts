import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  writeQuery,
  readQuery,
  bootstrapSchema,
  createFact,
  FactInvariantError,
  INVARIANT_CYPHER,
} from "@/lib/graph";

async function seedWorld() {
  await writeQuery("CREATE (s:System { id: 'relay', name: 'Relay' })");
  await writeQuery("CREATE (p:Person { id: 'sofia', name: 'Sofia Reyes' })");
  await writeQuery("CREATE (d:Document { id: 'doc1', title: 'Forge Pipeline', doc_type: 'wiki' })");
}

describe("createFact invariant", () => {
  beforeAll(async () => {
    await wipeGraph();
    await bootstrapSchema();
    await seedWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("fact with no CONCERNS → throws, nothing written", async () => {
    await expect(
      createFact({
        factId: "f-no-concerns",
        text: "test fact",
        concerns: [],
        extractedFrom: { docId: "doc1" },
      }),
    ).rejects.toThrow(FactInvariantError);

    const rows = await readQuery("MATCH (f:Fact { id: 'f-no-concerns' }) RETURN f");
    expect(rows).toHaveLength(0);
  });

  it("fact with CONCERNS but no source/stater → throws", async () => {
    await expect(
      createFact({
        factId: "f-no-source",
        text: "test fact",
        concerns: [{ label: "System", id: "relay" }],
      }),
    ).rejects.toThrow(FactInvariantError);

    const rows = await readQuery("MATCH (f:Fact { id: 'f-no-source' }) RETURN f");
    expect(rows).toHaveLength(0);
  });

  it("valid doc-extracted fact → node + CONCERNS + EXTRACTED_FROM edges exist", async () => {
    await createFact({
      factId: "f-doc-1",
      text: "Relay routes viewers to the cheapest healthy CDN",
      concerns: [{ label: "System", id: "relay" }],
      extractedFrom: { docId: "doc1" },
      embedding: Array(384).fill(0.01),
    });

    const factRows = await readQuery("MATCH (f:Fact { id: 'f-doc-1' }) RETURN f.text AS text");
    expect(factRows).toHaveLength(1);
    expect(factRows[0].text).toBe("Relay routes viewers to the cheapest healthy CDN");

    const concerns = await readQuery(
      "MATCH (f:Fact { id: 'f-doc-1' })-[:CONCERNS]->(s:System { id: 'relay' }) RETURN s.id AS id",
    );
    expect(concerns).toHaveLength(1);

    const extracted = await readQuery(
      "MATCH (f:Fact { id: 'f-doc-1' })-[:EXTRACTED_FROM]->(d:Document { id: 'doc1' }) RETURN d.id AS id",
    );
    expect(extracted).toHaveLength(1);
  });

  it("valid transcript fact → STATED_BY edge exists", async () => {
    await createFact({
      factId: "f-transcript-1",
      text: "A full bitrate ladder for a two-hour title takes about nine hours",
      concerns: [{ label: "System", id: "relay" }],
      statedBy: { personId: "sofia" },
      embedding: Array(384).fill(0.02),
    });

    const stated = await readQuery(
      "MATCH (f:Fact { id: 'f-transcript-1' })-[:STATED_BY]->(p:Person { id: 'sofia' }) RETURN p.id AS id",
    );
    expect(stated).toHaveLength(1);
  });

  it("invariant Cypher returns 0 rows after valid writes", async () => {
    const violations = await readQuery<{ factId: string }>(INVARIANT_CYPHER);
    expect(violations).toHaveLength(0);
  });

  it("invariant Cypher flags a manually-inserted orphan fact", async () => {
    // Manually insert a fact with no edges (bypasses createFact)
    await writeQuery("CREATE (f:Fact { id: 'f-orphan', text: 'orphan', embedding: [0.0] })");
    const violations = await readQuery<{ factId: string }>(INVARIANT_CYPHER);
    const ids = violations.map((v) => v.factId);
    expect(ids).toContain("f-orphan");
    // Clean up
    await writeQuery("MATCH (f:Fact { id: 'f-orphan' }) DELETE f");
  });
});
