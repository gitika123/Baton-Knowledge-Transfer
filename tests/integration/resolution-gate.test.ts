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
import { getAppData, _resetAppData } from "@/lib/appdata/port";
import { extractLiveUtterance } from "@/lib/ingest/live-extract";

const SESSION_ID = "resgate-session";
const PERSON_ID = "person-marcus";
const QUESTION_ID = "q-resgate-1";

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

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery(`MERGE (p:Person { id: $id, name: 'Marcus Webb', status: 'departing' })`, { id: PERSON_ID });
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery(`MERGE (s:KTSession { id: $id, status: 'active', projectId: 'video-delivery' })`, { id: SESSION_ID });

  // Seed a queued question
  const appdata = await getAppData();
  const db = (appdata as any).getDb();
  db.prepare(`DELETE FROM questions`).run();
  db.prepare(`DELETE FROM notifications`).run();
  db.prepare(
    `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'asked', ?)`,
  ).run(QUESTION_ID, "How does Relay handle CDN failover?", "jamie", "marcus", new Date().toISOString());

  // Create Question node in graph
  await writeQuery(
    `CREATE (q:Question { id: $id, text: $text, status: 'asked' })`,
    { id: QUESTION_ID, text: "How does Relay handle CDN failover?" },
  );
}

describe("resolution gate (D8.4)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await seedWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("judge-verify returns factId → ANSWERED_BY_FACT edge, status resolved, notification row", async () => {
    installFakeFixtures({
      "extract-live": [
        liveExtractionJson([
          { text: "Relay handles CDN failover by steering to the backup CDN when health checks fail", verbatimQuote: "steering to the backup CDN when health checks fail", concerns: [{ name: "Relay", kind: "System" }] },
          { text: "The failover is automatic and takes under 30 seconds", verbatimQuote: "automatic and takes under 30 seconds", concerns: [{ name: "Relay", kind: "System" }] },
        ]),
      ],
      "judge-contra": [JSON.stringify({ contradicts: false, reason: "no" })],
    });

    // The judge-verify fixture returns the first fact's id.
    // We need to know the fact id before the judge runs, but the id is generated
    // inside extractLiveUtterance. So we use a fixture that returns a non-null
    // factId — the gate will match it to the first fact if the id doesn't match.
    // Actually, the gate checks `facts.find(f => f.id === verdict.factId)`.
    // If not found, it falls back to facts[0]. So we can return any non-null string.
    installFakeFixtures({
      "extract-live": [
        liveExtractionJson([
          { text: "Relay handles CDN failover by steering to the backup CDN when health checks fail", verbatimQuote: "steering to the backup CDN when health checks fail", concerns: [{ name: "Relay", kind: "System" }] },
          { text: "The failover is automatic and takes under 30 seconds", verbatimQuote: "automatic and takes under 30 seconds", concerns: [{ name: "Relay", kind: "System" }] },
        ]),
      ],
      "judge-contra": [JSON.stringify({ contradicts: false, reason: "no" })],
      "judge-verify": [JSON.stringify({ answersQuestion: true, factId: "will-be-matched-to-first", reason: "The first fact directly answers the question." })],
    });

    const result = await extractLiveUtterance({
      utterance: "Relay handles CDN failover by steering to the backup CDN when health checks fail. The failover is automatic and takes under 30 seconds.",
      sessionId: SESSION_ID,
      statedByPersonId: PERSON_ID,
      activeCandidate: { type: "escalation", questionId: QUESTION_ID },
    });

    expect(result.facts.length).toBe(2);
    expect(result.resolutionGate).toBe("passed");
    expect(result.resolvedQuestionId).toBe(QUESTION_ID);

    // Verify ANSWERED_BY_FACT edge
    const edges = await readQuery<{ qid: string; fid: string }>(
      `MATCH (q:Question { id: $qid })-[:ANSWERED_BY_FACT]->(f:Fact) RETURN q.id AS qid, f.id AS fid`,
      { qid: QUESTION_ID },
    );
    expect(edges.length).toBeGreaterThanOrEqual(1);

    // Verify question status = resolved in appdata
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    const q = db.prepare(`SELECT status FROM questions WHERE id = ?`).get(QUESTION_ID) as any;
    expect(q.status).toBe("resolved");

    // Verify notification row exists for the asker (jamie)
    const notifs = db.prepare(`SELECT * FROM notifications WHERE user_id = 'jamie' AND kind = 'escalation_resolved'`).all() as any[];
    expect(notifs.length).toBeGreaterThanOrEqual(1);
    const payload = JSON.parse(notifs[0].payload_json);
    expect(payload.questionText).toContain("CDN failover");
    expect(payload.answerText).toContain("CDN");
    expect(payload.citation).toBeDefined();
  }, 30000);

  it("judge-verify returns null → status stays 'asked', NO notification, gate failed", async () => {
    // Reset question status to 'asked'
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    db.prepare(`UPDATE questions SET status = 'asked' WHERE id = ?`).run(QUESTION_ID);
    await writeQuery(`MATCH (q:Question { id: $qid }) SET q.status = 'asked'`, { qid: QUESTION_ID });

    // Clear notifications from the first test
    db.prepare(`DELETE FROM notifications`).run();

    installFakeFixtures({
      "extract-live": [
        liveExtractionJson([
          { text: "Hmm, that's a good question, lots of factors involved", verbatimQuote: "lots of factors involved", concerns: [{ name: "Relay", kind: "System" }] },
        ]),
      ],
      "judge-contra": [JSON.stringify({ contradicts: false, reason: "no" })],
      "judge-verify": [JSON.stringify({ answersQuestion: false, factId: null, reason: "The fact does not answer the question." })],
    });

    const result = await extractLiveUtterance({
      utterance: "Hmm, that's a good question, lots of factors involved.",
      sessionId: SESSION_ID,
      statedByPersonId: PERSON_ID,
      activeCandidate: { type: "escalation", questionId: QUESTION_ID },
    });

    expect(result.facts.length).toBe(1);
    expect(result.resolutionGate).toBe("failed");
    expect(result.resolvedQuestionId).toBeUndefined();

    // Status stays 'asked'
    const q = db.prepare(`SELECT status FROM questions WHERE id = ?`).get(QUESTION_ID) as any;
    expect(q.status).toBe("asked");

    // NO notification
    const notifs = db.prepare(`SELECT * FROM notifications WHERE user_id = 'jamie'`).all() as any[];
    expect(notifs.length).toBe(0);
  }, 30000);
});
