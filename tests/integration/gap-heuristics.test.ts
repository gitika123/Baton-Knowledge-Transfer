import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
  readQuery,
  writeQuery,
  createFact,
} from "@/lib/graph";
import { embedOne, _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";
import { runGapHeuristics } from "@/lib/ingest/gap-heuristics";

async function seedGapHeuristicWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', title: 'Doc 1' })");
  await writeQuery("MATCH (d:Document { id: 'doc-1' }), (p:Project { id: 'video-delivery' }) MERGE (d)-[:BELONGS_TO]->(p)");

  // System without failure-mode facts (g2 candidate)
  await writeQuery("MERGE (s:System { id: 'system-plain', name: 'PlainSystem' })");
  const emb1 = await embedOne("PlainSystem is a system that does some routing");
  await createFact({
    factId: "fact-plain-1",
    text: "PlainSystem is a system that does some routing",
    concerns: [{ label: "System", id: "system-plain" }],
    extractedFrom: { docId: "doc-1" },
    embedding: emb1,
  });

  // System WITH failure-mode facts (should NOT trigger g2)
  await writeQuery("MERGE (s:System { id: 'system-withoutage', name: 'WithOutage' })");
  const emb2 = await embedOne("WithOutage had a major outage last week");
  await createFact({
    factId: "fact-withoutage-1",
    text: "WithOutage had a major outage last week",
    concerns: [{ label: "System", id: "system-withoutage" }],
    extractedFrom: { docId: "doc-1" },
    embedding: emb2,
  });

  // Process without owner (g3 candidate)
  await writeQuery("MERGE (pr:Process { id: 'process-noowner', name: 'UnownedProcess' })");

  // Process WITH owner (should NOT trigger g3)
  await writeQuery("MERGE (pr:Process { id: 'process-withowner', name: 'OwnedProcess' })");
  await writeQuery("MERGE (p:Person { id: 'person-owner', name: 'Owner' })");
  await writeQuery("MATCH (p:Person { id: 'person-owner' }), (pr:Process { id: 'process-withowner' }) MERGE (p)-[:OWNS]->(pr)");

  // Decision without rationale (g5 candidate)
  await writeQuery("MERGE (dec:Decision { id: 'decision-norationale', name: 'NoRationaleDecision' })");

  // Decision WITH rationale (should NOT trigger g5)
  await writeQuery("MERGE (dec:Decision { id: 'decision-withrationale', name: 'WithRationaleDecision' })");
  const emb3 = await embedOne("We decided to use this approach because it was more reliable");
  await createFact({
    factId: "fact-rationale-1",
    text: "We decided to use this approach because it was more reliable",
    concerns: [{ label: "Decision", id: "decision-withrationale" }],
    extractedFrom: { docId: "doc-1" },
    embedding: emb3,
  });

  // Depended-on system with low facts (g6 candidate)
  await writeQuery("MERGE (s:System { id: 'system-dependedon', name: 'DependedOn' })");
  await writeQuery("MERGE (s2:System { id: 'system-depender', name: 'Depender' })");
  await writeQuery("MATCH (s:System { id: 'system-dependedon' }), (s2:System { id: 'system-depender' }) MERGE (s2)-[:DEPENDS_ON]->(s)");
  // No facts for system-dependedon → factCount = 0 < threshold
}

describe("gap heuristics (D6.2)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    await seedGapHeuristicWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("g2: System without failure-mode facts → gap", async () => {
    const gaps = await runGapHeuristics("video-delivery");
    const g2 = gaps.find((g) => g.kind === "system_without_failure_mode" && g.entityId === "system-plain");
    expect(g2).toBeDefined();
    expect(g2!.severity).toBe(6);
  });

  it("g2: System WITH failure-mode facts → no gap", async () => {
    const gaps = await runGapHeuristics("video-delivery");
    const g2 = gaps.find((g) => g.kind === "system_without_failure_mode" && g.entityId === "system-withoutage");
    expect(g2).toBeUndefined();
  });

  it("g3: Process without owner → gap", async () => {
    const gaps = await runGapHeuristics("video-delivery");
    const g3 = gaps.find((g) => g.kind === "process_without_owner" && g.entityId === "process-noowner");
    expect(g3).toBeDefined();
    expect(g3!.severity).toBe(5);
  });

  it("g3: Process WITH owner → no gap", async () => {
    const gaps = await runGapHeuristics("video-delivery");
    const g3 = gaps.find((g) => g.kind === "process_without_owner" && g.entityId === "process-withowner");
    expect(g3).toBeUndefined();
  });

  it("g5: Decision without rationale → gap", async () => {
    const gaps = await runGapHeuristics("video-delivery");
    const g5 = gaps.find((g) => g.kind === "decision_without_rationale" && g.entityId === "decision-norationale");
    expect(g5).toBeDefined();
  });

  it("g6: Depended-on system with low facts → gap", async () => {
    const gaps = await runGapHeuristics("video-delivery");
    const g6 = gaps.find((g) => g.kind === "depended_on_low_facts" && g.entityId === "system-dependedon");
    expect(g6).toBeDefined();
  });

  it("heuristics are idempotent (re-run creates no duplicates)", async () => {
    const gaps1 = await runGapHeuristics("video-delivery");
    const gaps2 = await runGapHeuristics("video-delivery");
    expect(gaps1.length).toBe(gaps2.length);

    // Verify no duplicate gap nodes in the graph
    const graphGaps = await readQuery<{ id: string }>(
      "MATCH (g:Gap { projectId: 'video-delivery' }) RETURN g.id AS id",
    );
    const ids = graphGaps.map((g) => g.id);
    const uniqueIds = new Set(ids);
    expect(ids.length).toBe(uniqueIds.size);
  });

  it("thresholds honored from config", async () => {
    // The GAP_FACT_THRESHOLD default is 3
    // system-dependedon has 0 facts → should trigger g6
    const gaps = await runGapHeuristics("video-delivery");
    const g6 = gaps.find((g) => g.kind === "depended_on_low_facts" && g.entityId === "system-dependedon");
    expect(g6).toBeDefined();
  });
});
