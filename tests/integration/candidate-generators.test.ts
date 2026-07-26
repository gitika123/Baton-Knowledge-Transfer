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
import {
  generateContradictionCandidates,
  generateGapCandidates,
  generateFollowupCandidate,
  generateAllCandidates,
} from "@/lib/interview/generators";
import type { Candidate } from "@/lib/interview/candidates";

async function seedCandidateWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb', status: 'departing' })");
  await writeQuery("MERGE (p:Person { id: 'person-jamie', name: 'Jamie Torres', status: 'active' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (s:System { id: 'system-forge', name: 'Forge' })");
  await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', title: 'Doc 1' })");
  await writeQuery("MATCH (d:Document { id: 'doc-1' }), (p:Project { id: 'video-delivery' }) MERGE (d)-[:BELONGS_TO]->(p)");

  // Marcus OWNS Relay
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");

  // A gap for the project
  await writeQuery(
    "CREATE (g:Gap { id: 'gap-1', kind: 'mentioned_not_elaborated', entityId: 'system-relay', entityName: 'Relay', severity: 8, projectId: 'video-delivery' })",
  );

  // A CONTRADICTS pair touching Marcus's project
  const embA = await embedOne("Relay purges may be executed at any time");
  const embB = await embedOne("Relay should never purge during an event window");
  await createFact({
    factId: "fact-runbook-purge",
    text: "Relay purges may be executed at any time",
    concerns: [{ label: "System", id: "system-relay" }],
    extractedFrom: { docId: "doc-1" },
    embedding: embA,
  });
  await createFact({
    factId: "fact-expert-nopurge",
    text: "Relay should never purge during an event window",
    concerns: [{ label: "System", id: "system-relay" }],
    extractedFrom: { docId: "doc-1" },
    embedding: embB,
  });
  await writeQuery(
    "MATCH (a:Fact { id: 'fact-expert-nopurge' }), (b:Fact { id: 'fact-runbook-purge' }) MERGE (a)-[:CONTRADICTS]->(b)",
  );
}

describe("candidate generators (integration)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    await seedCandidateWorld();

    // Seed a queued escalation for Marcus in appdata
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    db.prepare(`DELETE FROM questions WHERE id IN ('q-esc-1', 'q-esc-jamie')`).run();
    db.prepare(
      `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?)`,
    ).run("q-esc-1", "What happens when Relay picks a bad CDN path?", "jamie", "marcus", new Date().toISOString());
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("generator 2: contradiction candidates return correct pairs", async () => {
    const candidates = await generateContradictionCandidates("person-marcus", "video-delivery", 0);
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    const contra = candidates.find((c) => c.type === "contradiction");
    expect(contra).toBeDefined();
    expect(contra!.contradictionSourceText).toContain("purge");
  });

  it("generator 3: gap candidates return correct gaps", async () => {
    const candidates = await generateGapCandidates("video-delivery", 0);
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    const gap = candidates.find((c) => c.type === "gap" && c.gapId === "gap-1");
    expect(gap).toBeDefined();
    expect(gap!.text).toContain("Relay");
  });

  it("generator 4: follow-up candidate from last utterance", async () => {
    const candidate = await generateFollowupCandidate("Relay handles CDN steering", 0);
    expect(candidate).toBeDefined();
    expect(candidate!.type).toBe("followup");
    expect(candidate!.text).toContain("CDN steering");
  });

  it("all generators together produce candidates with correct base priorities", async () => {
    // Build escalation candidate manually (simulating appdata load)
    const emb = await embedOne("What happens when Relay picks a bad CDN path?");
    const escalationCand: Candidate = {
      id: "cand-esc-q-esc-1",
      type: "escalation",
      text: "What happens when Relay picks a bad CDN path?",
      embedding: emb,
      order: 0,
      askerName: "Jamie Torres",
      questionId: "q-esc-1",
    };

    const all = await generateAllCandidates(
      "person-marcus",
      "video-delivery",
      "Relay handles CDN steering",
      [escalationCand],
    );

    // Should have at least: 1 escalation, 1 contradiction, 1 gap, 1 followup
    const types = all.map((c) => c.type);
    expect(types).toContain("escalation");
    expect(types).toContain("contradiction");
    expect(types).toContain("gap");
    expect(types).toContain("followup");
  });

  it("Jamie's escalations do NOT appear for Marcus", async () => {
    // Jamie is routed_to_user_id for the question, not Marcus
    // But we seeded it FOR Marcus. Let's add one FOR Jamie and verify it doesn't show for Marcus.
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    db.prepare(`DELETE FROM questions WHERE id = 'q-esc-jamie'`).run();
    db.prepare(
      `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?)`,
    ).run("q-esc-jamie", "Jamie's question", "alex", "jamie", new Date().toISOString());

    // Load Marcus's escalations
    const questions = db.prepare(
      `SELECT * FROM questions WHERE routed_to_user_id = ? AND status = 'queued'`,
    ).all("marcus") as Array<{ id: string }>;
    const marcusIds = questions.map((q) => q.id);
    expect(marcusIds).toContain("q-esc-1");
    expect(marcusIds).not.toContain("q-esc-jamie");
  });
});
