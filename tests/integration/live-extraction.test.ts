import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
  readQuery,
  writeQuery,
} from "@/lib/graph";
import { _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";
import { installFakeFixtures, _resetLlmClient } from "@/lib/llm";
import { getAppData } from "@/lib/appdata/port";
import { extractLiveUtterance, computeSessionSummary, parseCandidateRef } from "@/lib/ingest/live-extract";

const SESSION_ID = "live-test-session";
const PROJECT_KEY = "video-delivery";
const PERSON_ID = "person-marcus";

function liveExtractionJson(facts: Array<{ text: string; verbatimQuote: string; concerns: Array<{ name: string; kind: string }> }>): string {
  return JSON.stringify({
    facts: facts.map((f) => ({ text: f.text, verbatimQuote: f.verbatimQuote, confidence: 0.9, concerns: f.concerns })),
    entities: Array.from(new Set(facts.flatMap((f) => f.concerns.map((c) => c.name)))).map((name) => {
      const kind = facts.flatMap((f) => f.concerns).find((c) => c.name === name)!.kind;
      return { name, kind };
    }),
    relations: [],
    contradictions: [],
  });
}

async function seedWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery(`MERGE (p:Project { id: $id, name: 'Video Delivery' })`, { id: PROJECT_KEY });
  await writeQuery(`MERGE (p:Person { id: $id, name: 'Marcus Webb', status: 'departing' })`, { id: PERSON_ID });
  await writeQuery(`MERGE (s:System { id: 'system-relay', name: 'Relay' })`);
  await writeQuery(`MERGE (s:System { id: 'system-showrunner', name: 'Showrunner' })`);
  await writeQuery(`MATCH (p:Person { id: $pid }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)`, { pid: PERSON_ID });
  await writeQuery(`MERGE (s:KTSession { id: $id, status: 'active', projectId: $pk })`, { id: SESSION_ID, pk: PROJECT_KEY });
}

describe("live extraction", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetLlmClient();
    await seedWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("extracts facts from an expert utterance with session provenance", async () => {
    installFakeFixtures({
      "extract-live": [
        liveExtractionJson([
          { text: "Relay steers between multiple CDNs using health checks", verbatimQuote: "Relay steers between multiple CDNs using health checks", concerns: [{ name: "Relay", kind: "System" }] },
          { text: "Relay picks the cheapest healthy CDN per viewer", verbatimQuote: "picks the cheapest healthy CDN per viewer", concerns: [{ name: "Relay", kind: "System" }] },
        ]),
      ],
      "judge-contra": [JSON.stringify({ contradicts: false, reason: "no contradiction" })],
    });

    const result = await extractLiveUtterance({
      utterance: "Relay steers between multiple CDNs using health checks and picks the cheapest healthy CDN per viewer.",
      sessionId: SESSION_ID,
      statedByPersonId: PERSON_ID,
    });

    expect(result.facts.length).toBe(2);
    expect(result.created).toBe(2);
    expect(result.merged).toBe(0);
    expect(result.warnings.length).toBe(0);

    // Verify provenance: EXTRACTED_FROM → KTSession + STATED_BY → Person
    for (const f of result.facts) {
      const rows = await readQuery<{ session: string; person: string }>(
        `MATCH (f:Fact { id: $fid })-[:EXTRACTED_FROM]->(s:KTSession)
         OPTIONAL MATCH (f)-[:STATED_BY]->(p:Person)
         RETURN s.id AS session, p.id AS person`,
        { fid: f.id },
      );
      expect(rows.length).toBe(1);
      expect(rows[0].session).toBe(SESSION_ID);
      expect(rows[0].person).toBe(PERSON_ID);
    }

    // Verify verbatimQuote stored
    const quotes = await readQuery<{ id: string; quote: string | null }>(
      `MATCH (f:Fact)-[:EXTRACTED_FROM]->(s:KTSession { id: $sid })
       RETURN f.id AS id, f.verbatimQuote AS quote`,
      { sid: SESSION_ID },
    );
    expect(quotes.length).toBe(2);
    expect(quotes.every((q) => q.quote && q.quote.length > 0)).toBe(true);
  }, 30000);

  it("dedupes: re-extracting the same utterance merges, not duplicates", async () => {
    installFakeFixtures({
      "extract-live": [
        liveExtractionJson([
          { text: "Relay steers between multiple CDNs using health checks", verbatimQuote: "Relay steers between multiple CDNs using health checks", concerns: [{ name: "Relay", kind: "System" }] },
        ]),
      ],
      "judge-contra": [JSON.stringify({ contradicts: false, reason: "no contradiction" })],
    });

    const result = await extractLiveUtterance({
      utterance: "Relay steers between multiple CDNs using health checks.",
      sessionId: SESSION_ID,
      statedByPersonId: PERSON_ID,
    });

    expect(result.facts.length).toBe(1);
    expect(result.merged).toBe(1);
    expect(result.created).toBe(0);

    // The fact count in the graph should not have increased
    const count = await readQuery<{ c: number }>(
      `MATCH (f:Fact)-[:EXTRACTED_FROM]->(s:KTSession { id: $sid }) RETURN count(f) AS c`,
      { sid: SESSION_ID },
    );
    // Should still be 2 from the first test (the merge appends source, doesn't create new)
    expect(count[0].c).toBe(2);
  }, 30000);

  it("links FILLS edge when active candidate is a gap", async () => {
    // Create a gap for Relay
    await writeQuery(
      `CREATE (g:Gap { id: 'gap-live-1', kind: 'mentioned_not_elaborated', entityId: 'system-relay', entityName: 'Relay', severity: 8, projectId: $pk })`,
      { pk: PROJECT_KEY },
    );

    installFakeFixtures({
      "extract-live": [
        liveExtractionJson([
          { text: "Relay uses a weighted scoring algorithm for CDN selection", verbatimQuote: "weighted scoring algorithm for CDN selection", concerns: [{ name: "Relay", kind: "System" }] },
        ]),
      ],
      "judge-contra": [JSON.stringify({ contradicts: false, reason: "no contradiction" })],
    });

    const result = await extractLiveUtterance({
      utterance: "Relay uses a weighted scoring algorithm for CDN selection.",
      sessionId: SESSION_ID,
      statedByPersonId: PERSON_ID,
      activeCandidate: { type: "gap", gapId: "gap-live-1" },
    });

    expect(result.gapsFilled).toContain("gap-live-1");

    // Verify FILLS edge
    const fills = await readQuery<{ factId: string; gapId: string }>(
      `MATCH (f:Fact)-[:FILLS]->(g:Gap { id: 'gap-live-1' }) RETURN f.id AS factId, g.id AS gapId`,
    );
    expect(fills.length).toBeGreaterThanOrEqual(1);

    // Verify gap status = filled
    const gapStatus = await readQuery<{ status: string }>(`MATCH (g:Gap { id: 'gap-live-1' }) RETURN g.status AS status`);
    expect(gapStatus[0].status).toBe("filled");
  }, 30000);

  it("links ANSWERED_BY_FACT edge when active candidate is an escalation", async () => {
    // Create a Question node in graph + appdata
    await writeQuery(
      `CREATE (q:Question { id: 'q-live-1', text: 'How does Relay handle CDN selection?', status: 'asked' })`,
    );
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    db.prepare(`DELETE FROM questions WHERE id = 'q-live-1'`).run();
    db.prepare(
      `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'asked', ?)`,
    ).run("q-live-1", "How does Relay handle CDN selection?", "jamie", "marcus", new Date().toISOString());

    installFakeFixtures({
      "extract-live": [
        liveExtractionJson([
          { text: "Relay selects CDNs based on real-time health metrics and cost", verbatimQuote: "selects CDNs based on real-time health metrics and cost", concerns: [{ name: "Relay", kind: "System" }] },
        ]),
      ],
      "judge-contra": [JSON.stringify({ contradicts: false, reason: "no contradiction" })],
      "judge-verify": [JSON.stringify({ answersQuestion: true, factId: "match-first", reason: "answers the question" })],
    });

    const result = await extractLiveUtterance({
      utterance: "Relay selects CDNs based on real-time health metrics and cost.",
      sessionId: SESSION_ID,
      statedByPersonId: PERSON_ID,
      activeCandidate: { type: "escalation", questionId: "q-live-1" },
    });

    expect(result.facts.length).toBe(1);

    // Verify ANSWERED_BY_FACT edge
    const edges = await readQuery<{ qid: string; fid: string }>(
      `MATCH (q:Question { id: 'q-live-1' })-[:ANSWERED_BY_FACT]->(f:Fact) RETURN q.id AS qid, f.id AS fid`,
    );
    expect(edges.length).toBeGreaterThanOrEqual(1);
  }, 30000);

  it("computeSessionSummary returns facts captured this session", async () => {
    const summary = await computeSessionSummary(SESSION_ID, PROJECT_KEY);
    expect(summary.factsCaptured.length).toBeGreaterThan(0);
    expect(summary.gapsFilled).toBeGreaterThanOrEqual(1); // gap-live-1 was filled
    // Each fact should have id, text, quote
    for (const f of summary.factsCaptured) {
      expect(f.id).toBeDefined();
      expect(f.text.length).toBeGreaterThan(0);
      expect(f.quote.length).toBeGreaterThan(0);
    }
  }, 15000);

  it("parseCandidateRef extracts gap and escalation refs", () => {
    expect(parseCandidateRef("cand-gap-gap-1", "gap")).toEqual({ type: "gap", gapId: "gap-1" });
    expect(parseCandidateRef("cand-esc-q-1", "escalation")).toEqual({ type: "escalation", questionId: "q-1" });
    expect(parseCandidateRef("cand-contra-xyz", "contradiction")).toEqual({ type: "contradiction" });
    expect(parseCandidateRef(null, null)).toBe(null);
    expect(parseCandidateRef(null, "gap")).toBe(null);
  });

  it("extraction failure is non-fatal (D4: never crash a session)", async () => {
    installFakeFixtures({}); // no fixtures → fake throws

    const result = await extractLiveUtterance({
      utterance: "This should not crash.",
      sessionId: SESSION_ID,
      statedByPersonId: PERSON_ID,
    });

    expect(result.facts.length).toBe(0);
    expect(result.warnings.length).toBeGreaterThan(0);
    // The function did not throw — it returned gracefully
  }, 15000);
});
