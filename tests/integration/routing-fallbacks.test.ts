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
import { resolveRouting } from "@/lib/ask/routing";

async function seedRoutingWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb', status: 'departing' })");
  await writeQuery("MERGE (p:Person { id: 'person-jamie', name: 'Jamie Torres', status: 'active' })");
  await writeQuery("MERGE (p:Person { id: 'person-sofia', name: 'Sofia Reyes', status: 'departed' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', title: 'Doc 1' })");

  // Marcus OWNS Relay
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");

  // Create a KT session with Jamie as giver
  await writeQuery("MERGE (s:KTSession { id: 'kts-1', kind: 'legacy', status: 'processed', title: 'Jamie KT', heldAt: '2026-01-01T00:00:00Z' })");
  await writeQuery("MATCH (s:KTSession { id: 'kts-1' }), (p:Project { id: 'video-delivery' }) MERGE (s)-[:BELONGS_TO]->(p)");
  await writeQuery("MATCH (s:KTSession { id: 'kts-1' }), (p:Person { id: 'person-jamie' }) MERGE (s)-[:GIVEN_BY]->(p)");

  // Sofia stated facts about Relay
  const emb = await embedOne("Relay routes traffic to CDNs");
  await createFact({
    factId: "fact-1",
    text: "Relay routes traffic to CDNs",
    concerns: [{ label: "System", id: "system-relay" }],
    extractedFrom: { docId: "doc-1" },
    statedBy: { personId: "person-sofia" },
    embedding: emb,
  });
}

describe("routing fallbacks (D8.1 rule chain)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    await seedRoutingWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("rule 1: Marcus owns Relay → routes to Marcus", async () => {
    const result = await resolveRouting("How does Relay handle CDN routing?", "video-delivery");
    expect(result.ruleNumber).toBe(1);
    expect(result.routedToName).toContain("Marcus");
  });

  it("rule 2: delete Marcus's OWNS edges → routes to Jamie (recent session giver)", async () => {
    // Remove OWNS edge
    await writeQuery("MATCH (p:Person { id: 'person-marcus' })-[r:OWNS]->(s:System { id: 'system-relay' }) DELETE r");

    const result = await resolveRouting("How does Relay handle CDN routing?", "video-delivery");
    expect(result.ruleNumber).toBe(2);
    expect(result.routedToName).toContain("Jamie");

    // Restore OWNS edge for subsequent tests
    await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");
  });

  it("rule 3: delete sessions → routes to dominant stater (but Sofia is departed, so triage)", async () => {
    // Remove OWNS edge and session
    await writeQuery("MATCH (p:Person { id: 'person-marcus' })-[r:OWNS]->(s:System { id: 'system-relay' }) DELETE r");
    await writeQuery("MATCH (s:KTSession { id: 'kts-1' }) DETACH DELETE s");

    const result = await resolveRouting("How does Relay handle CDN routing?", "video-delivery");
    // Sofia is departed, so she's excluded from rule 3 → triage
    expect(result.ruleNumber).toBe(4);
    expect(result.routedToName).toContain("triage");
  });

  it("empty world → triage", async () => {
    await wipeGraph();
    await bootstrapSchema();
    await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");

    const result = await resolveRouting("What is the meaning of life?", "video-delivery");
    expect(result.ruleNumber).toBe(4);
    expect(result.routedToName).toContain("triage");
  });

  it("Sofia (departed) is NEVER a routing target even where she is the dominant stater", async () => {
    // Set up: Sofia is the only stater for Relay, no owners, no sessions
    await wipeGraph();
    await bootstrapSchema();
    await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
    await writeQuery("MERGE (p:Person { id: 'person-sofia', name: 'Sofia Reyes', status: 'departed' })");
    await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
    await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', title: 'Doc 1' })");

    const emb = await embedOne("Relay routes traffic to CDNs");
    await createFact({
      factId: "fact-1",
      text: "Relay routes traffic to CDNs",
      concerns: [{ label: "System", id: "system-relay" }],
      extractedFrom: { docId: "doc-1" },
      statedBy: { personId: "person-sofia" },
      embedding: emb,
    });

    const result = await resolveRouting("How does Relay handle CDN routing?", "video-delivery");
    // Sofia is departed → excluded from rule 3 → triage
    expect(result.routedToName).not.toContain("Sofia");
    expect(result.ruleNumber).toBe(4);
  });
});
