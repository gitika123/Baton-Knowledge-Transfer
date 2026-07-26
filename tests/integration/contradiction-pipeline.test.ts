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
import { getAppData, _resetAppData } from "@/lib/appdata/port";
import { installFakeFixtures, _resetLlmClient } from "@/lib/llm";
import { checkContradictions, contradictionCandidateFromVerdict } from "@/lib/interview/contradiction";

async function seedContradictionWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (d:Document { id: 'doc-runbook', filename: 'relay-runbook.md', title: 'Relay Runbook' })");
  await writeQuery("MATCH (d:Document { id: 'doc-runbook' }), (p:Project { id: 'video-delivery' }) MERGE (d)-[:BELONGS_TO]->(p)");

  // Seed the runbook fact: "purges may be executed at any time"
  const embRunbook = await embedOne("Relay cache purges may be executed at any time without restriction");
  await createFact({
    factId: "fact-runbook-purge",
    text: "Relay cache purges may be executed at any time without restriction",
    concerns: [{ label: "System", id: "system-relay" }],
    extractedFrom: { docId: "doc-runbook" },
    embedding: embRunbook,
  });
}

describe("contradiction pipeline (integration)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await seedContradictionWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("fake judge true → CONTRADICTS edge created", async () => {
    // Install fake judge that returns contradicts: true
    installFakeFixtures({
      "judge-contra": [
        JSON.stringify({ contradicts: true, reason: "The runbook says purges are allowed anytime, but the expert says never during events." }),
      ],
    });

    // Insert a new fact that contradicts the runbook
    const embNew = await embedOne("Relay cache purges should never be executed during an event window");
    await createFact({
      factId: "fact-expert-nopurge",
      text: "Relay cache purges should never be executed during an event window",
      concerns: [{ label: "System", id: "system-relay" }],
      extractedFrom: { docId: "doc-runbook" },
      embedding: embNew,
    });

    // Run contradiction check
    const verdicts = await checkContradictions("fact-expert-nopurge", "Relay cache purges should never be executed during an event window");

    expect(verdicts.length).toBeGreaterThanOrEqual(1);
    expect(verdicts[0].contradicts).toBe(true);
    expect(verdicts[0].targetFactId).toBe("fact-runbook-purge");

    // Verify CONTRADICTS edge exists in graph
    const edges = await readQuery<{ a: string; b: string }>(
      `MATCH (a:Fact { id: 'fact-expert-nopurge' })-[:CONTRADICTS]->(b:Fact { id: 'fact-runbook-purge' })
       RETURN a.id AS a, b.id AS b`,
    );
    expect(edges.length).toBe(1);
  });

  it("contradiction candidate generated from verdict", async () => {
    const candidate = await contradictionCandidateFromVerdict(
      "Relay cache purges should never be executed during an event window",
      "Relay cache purges may be executed at any time without restriction",
      "fact-runbook-purge",
      0,
    );
    expect(candidate.type).toBe("contradiction");
    expect(candidate.contradictionSourceText).toContain("purges may be executed at any time");
    expect(candidate.contradictionFactId).toBe("fact-runbook-purge");
  });

  it("fake judge false → no edge, no candidate", async () => {
    // Wipe and reseed
    await seedContradictionWorld();

    // Install fake judge that returns contradicts: false
    installFakeFixtures({
      "judge-contra": [
        JSON.stringify({ contradicts: false, reason: "These facts are about different topics." }),
      ],
    });

    // Insert a new fact that does NOT contradict (different topic)
    const embNew = await embedOne("Relay uses multiple CDN providers for redundancy");
    await createFact({
      factId: "fact-expert-cdn",
      text: "Relay uses multiple CDN providers for redundancy",
      concerns: [{ label: "System", id: "system-relay" }],
      extractedFrom: { docId: "doc-runbook" },
      embedding: embNew,
    });

    const verdicts = await checkContradictions("fact-expert-cdn", "Relay uses multiple CDN providers for redundancy");
    expect(verdicts.length).toBe(0);

    // Verify no CONTRADICTS edge
    const edges = await readQuery<{ a: string }>(
      `MATCH (a:Fact { id: 'fact-expert-cdn' })-[:CONTRADICTS]->() RETURN a.id AS a`,
    );
    expect(edges.length).toBe(0);
  });
});
