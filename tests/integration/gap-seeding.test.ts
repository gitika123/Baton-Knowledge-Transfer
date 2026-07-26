import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
  readQuery,
  writeQuery,
  createFact,
} from "@/lib/graph";
import { refreshGaps } from "@/lib/ingest/gap-seeding";
import { embedOne, _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";

async function seedGapWorld() {
  await wipeGraph();
  await bootstrapSchema();

  // Create project
  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");

  // Create systems
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (s:System { id: 'system-forge', name: 'Forge' })");
  await writeQuery("MERGE (s:System { id: 'system-manifest-service', name: 'Manifest Service' })");

  // Create documents
  await writeQuery(
    "MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', status: 'done', title: 'Doc 1' })",
  );
  await writeQuery(
    "MATCH (d:Document { id: 'doc-1' }), (p:Project { id: 'video-delivery' }) MERGE (d)-[:BELONGS_TO]->(p)",
  );

  // Create facts:
  // - "manifest service" mentioned in 2+ short facts (no elaboration) → g1 gap
  // - A caution-flavored fact with no resolution → g4 gap
  const facts = [
    // Short mentions of manifest service (g1 trigger)
    { id: "fact-m1", text: "Manifest service exists", concern: "system-manifest-service" },
    { id: "fact-m2", text: "Manifest service is used", concern: "system-manifest-service" },
    // Elaborated fact about Relay (no g1 gap)
    { id: "fact-r1", text: "Relay is the multi-CDN routing layer that evaluates per-request signals to steer viewers to the cheapest healthy CDN endpoint based on real-time health metrics", concern: "system-relay" },
    // Caution-flavored fact (g4 trigger)
    { id: "fact-c1", text: "Never purge CDN caches during a live event without coordination — it is a critical risk that can cause origin saturation", concern: "system-relay" },
    // Normal fact about Forge
    { id: "fact-f1", text: "Forge takes a master mezzanine and produces a bitrate ladder for adaptive streaming", concern: "system-forge" },
  ];

  for (const fact of facts) {
    const emb = await embedOne(fact.text);
    await createFact({
      factId: fact.id,
      text: fact.text,
      concerns: [{ label: "System", id: fact.concern }],
      extractedFrom: { docId: "doc-1" },
      embedding: emb,
    });
  }
}

describe("gap seeding (g1 + g4 heuristics)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    await seedGapWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("g1 flags manifest service (mentioned, never elaborated in fixtures)", async () => {
    const gaps = await refreshGaps("video-delivery");
    const g1Gaps = gaps.filter((g) => g.kind === "mentioned_not_elaborated");
    const manifestGap = g1Gaps.find((g) => g.entityName?.toLowerCase().includes("manifest"));
    expect(manifestGap).toBeDefined();
  });

  it("g4 flags the caution-flavored fixture fact", async () => {
    const gaps = await refreshGaps("video-delivery");
    const g4Gaps = gaps.filter((g) => g.kind === "risk_without_resolution");
    expect(g4Gaps.length).toBeGreaterThanOrEqual(1);
    // The caution fact should be flagged
    const cautionGap = g4Gaps.find((g) => g.factText?.includes("purge"));
    expect(cautionGap).toBeDefined();
  });

  it("gap severity ordering is deterministic", async () => {
    const gaps1 = await refreshGaps("video-delivery");
    const gaps2 = await refreshGaps("video-delivery");
    // Same gaps in same order
    expect(gaps2.map((g) => g.id)).toEqual(gaps1.map((g) => g.id));
    // Sorted by severity descending
    for (let i = 1; i < gaps2.length; i++) {
      expect(gaps2[i].severity).toBeLessThanOrEqual(gaps2[i - 1].severity);
    }
  });

  it("re-running gap refresh doesn't duplicate Gap nodes", async () => {
    await refreshGaps("video-delivery");
    const count1 = await readQuery<{ count: number }>("MATCH (g:Gap) RETURN count(g) AS count");
    await refreshGaps("video-delivery");
    const count2 = await readQuery<{ count: number }>("MATCH (g:Gap) RETURN count(g) AS count");
    expect(count2[0].count).toBe(count1[0].count);
  });
});
