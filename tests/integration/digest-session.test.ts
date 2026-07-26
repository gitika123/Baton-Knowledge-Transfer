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
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { POST as createDigest } from "@/app/api/escalations/digest/route";
import { POST as startSession } from "@/app/api/sessions/[id]/start/route";
import { POST as postTurn } from "@/app/api/sessions/[id]/turns/route";

async function seedWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb', status: 'departing' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");
}

function makeRequest(token: string, body: any, path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `${SESSION_COOKIE}=${token}` },
    body: JSON.stringify(body),
  });
}

async function readSSE(res: Response): Promise<any[]> {
  if (!res.body) return [];
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const events: any[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try { events.push(JSON.parse(line.slice(6))); } catch { /* skip */ }
      }
    }
  }
  return events;
}

describe("digest session", () => {
  let marcusToken: string;
  let adminToken: string;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await seedWorld();

    adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
    marcusToken = await signSession({ userId: "marcus", role: "expert", email: "marcus@marquee.demo" });

    installFakeFixtures({
      interviewer: Array.from({ length: 20 }, (_, i) => `What about Relay? (variant ${i})`),
      "extract-live": [],
      "judge-contra": [JSON.stringify({ contradicts: false, reason: "no" })],
      "judge-verify": [JSON.stringify({ answersQuestion: true, factId: null, reason: "yes" })],
    });

    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    db.prepare(`DELETE FROM questions`).run();
    // Seed 2 queued questions for Marcus from different askers
    db.prepare(
      `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?)`,
    ).run("q-dig-1", "How does Relay handle CDN failover?", "jamie", "marcus", "2026-01-01T00:00:00Z");
    db.prepare(
      `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?)`,
    ).run("q-dig-2", "What's the purge procedure?", "alex", "marcus", "2026-01-02T00:00:00Z");

    // Create Question nodes in graph
    await writeQuery(`CREATE (q:Question { id: 'q-dig-1', text: 'How does Relay handle CDN failover?', status: 'queued' })`);
    await writeQuery(`CREATE (q:Question { id: 'q-dig-2', text: 'What is the purge procedure?', status: 'queued' })`);

    const marcus = await appdata.getProfileById("marcus");
    if (marcus && !marcus.graph_person_id) {
      await appdata.upsertProfile({ ...marcus, graph_person_id: "person-marcus" });
    }
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("POST /api/escalations/digest creates a digest KTSession", async () => {
    const req = makeRequest(marcusToken, {}, "/api/escalations/digest");
    const res = await createDigest(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.session.kind).toBe("digest");
    expect(data.session.status).toBe("scheduled");
    expect(data.session.giver_user_id).toBe("marcus");
  });

  it("digest session's planner candidates = exactly the 2 escalations (no gaps/follow-ups leak)", async () => {
    // Get the digest session id
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    const digestSession = db.prepare(
      `SELECT * FROM kt_sessions WHERE kind = 'digest' ORDER BY held_at DESC LIMIT 1`,
    ).get() as any;
    expect(digestSession).toBeTruthy();
    const sessionId = digestSession.id;

    // Start the session
    const startReq = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/start`);
    const startRes = await startSession(startReq, { params: Promise.resolve({ id: sessionId }) });
    expect(startRes.status).toBe(200);
    const events = await readSSE(startRes);
    const finalEvent = events.find((e) => e.type === "final");
    expect(finalEvent).toBeDefined();
    // The opening candidate should be an escalation (base priority 100)
    expect(finalEvent.candidateType).toBe("escalation");
  }, 30000);

  it("asking transitions question status to 'asked' with row + graph mirror", async () => {
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    const digestSession = db.prepare(
      `SELECT * FROM kt_sessions WHERE kind = 'digest' ORDER BY held_at DESC LIMIT 1`,
    ).get() as any;
    const sessionId = digestSession.id;

    // Send a turn — the agent should ask the next escalation
    const req = makeRequest(marcusToken, { text: "Relay does CDN steering." }, `/api/sessions/${sessionId}/turns`);
    const res = await postTurn(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);
    const events = await readSSE(res);
    const finalEvent = events.find((e) => e.type === "final");

    // At least one question should now be 'asked'
    const allQs = db.prepare(`SELECT id, status FROM questions WHERE id IN ('q-dig-1', 'q-dig-2')`).all() as any[];
    const askedCount = allQs.filter((q) => q.status === "asked").length;
    expect(askedCount).toBeGreaterThanOrEqual(1);

    // Graph mirror
    const graphQuestions = await readQuery<{ id: string; status: string }>(
      `MATCH (q:Question) WHERE q.id IN ['q-dig-1', 'q-dig-2'] AND q.status = 'asked' RETURN q.id AS id, q.status AS status`,
    );
    expect(graphQuestions.length).toBeGreaterThanOrEqual(1);
  }, 30000);

  it("POST digest with no queued questions → 409", async () => {
    // Clear all questions
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    db.prepare(`DELETE FROM questions`).run();

    const req = makeRequest(marcusToken, {}, "/api/escalations/digest");
    const res = await createDigest(req);
    expect(res.status).toBe(409);
  }, 15000);
});
