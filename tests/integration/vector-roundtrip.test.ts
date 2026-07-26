import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  writeQuery,
  readQuery,
  bootstrapSchema,
  createFact,
} from "@/lib/graph";
import { embed, embedOne } from "@/lib/embed";

async function seedWorld() {
  await writeQuery("CREATE (s:System { id: 'forge', name: 'Forge' })");
  await writeQuery("CREATE (s2:System { id: 'relay', name: 'Relay' })");
  await writeQuery("CREATE (s3:System { id: 'showrunner', name: 'Showrunner' })");
  await writeQuery("CREATE (d:Document { id: 'doc-forge', title: 'Forge Pipeline', doc_type: 'wiki' })");
  await writeQuery("CREATE (d2:Document { id: 'doc-playbook', title: 'Live Event Playbook', doc_type: 'policy' })");
  await writeQuery("CREATE (d3:Document { id: 'doc-incidents', title: 'Relay Incident Log', doc_type: 'issues' })");
}

describe("vector search roundtrip", () => {
  beforeAll(async () => {
    await wipeGraph();
    await bootstrapSchema();
    await seedWorld();

    // Create 3 facts with real embeddings
    const [emb1, emb2, emb3] = await embed([
      "A full bitrate ladder for a two-hour title takes about nine hours end to end",
      "A change freeze starts 4 hours before every live event window",
      "Full CDN cache purges stampede origin during peak concurrent viewers",
    ]);

    await createFact({
      factId: "fact-nine-hours",
      text: "A full bitrate ladder for a two-hour title takes about nine hours end to end",
      concerns: [{ label: "System", id: "forge" }],
      extractedFrom: { docId: "doc-forge" },
      embedding: emb1,
    });

    await createFact({
      factId: "fact-freeze",
      text: "A change freeze starts 4 hours before every live event window",
      concerns: [{ label: "System", id: "showrunner" }],
      extractedFrom: { docId: "doc-playbook" },
      embedding: emb2,
    });

    await createFact({
      factId: "fact-purge",
      text: "Full CDN cache purges stampede origin during peak concurrent viewers",
      concerns: [{ label: "System", id: "relay" }],
      extractedFrom: { docId: "doc-incidents" },
      embedding: emb3,
    });
  }, 120000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("query 'how long does an encode ladder take?' → nine-hours fact is top-1", async () => {
    const queryEmb = await embedOne("how long does an encode ladder take?");
    const results = await readQuery<{ factId: string; score: number }>(
      `CALL db.index.vector.queryNodes('fact_embedding', 3, $embedding)
       YIELD node, score
       MATCH (node:Fact)
       RETURN node.id AS factId, score
       ORDER BY score DESC`,
      { embedding: queryEmb },
    );
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].factId).toBe("fact-nine-hours");
  }, 30000);
});
