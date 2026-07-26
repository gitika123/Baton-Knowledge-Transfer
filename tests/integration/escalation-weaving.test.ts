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
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { POST as createSession } from "@/app/api/sessions/route";
import { POST as startSession } from "@/app/api/sessions/[id]/start/route";
import { POST as postTurn } from "@/app/api/sessions/[id]/turns/route";
import { POST as endSession } from "@/app/api/sessions/[id]/end/route";

async function seedWeavingWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb', status: 'departing' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");
  await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', title: 'Doc 1' })");
  await writeQuery("MATCH (d:Document { id: 'doc-1' }), (p:Project { id: 'video-delivery' }) MERGE (d)-[:BELONGS_TO]->(p)");

  // A gap for the project
  await writeQuery(
    "CREATE (g:Gap { id: 'gap-1', kind: 'mentioned_not_elaborated', entityId: 'system-relay', entityName: 'Relay', severity: 8, projectId: 'video-delivery' })",
  );

  // A fact about Relay
  const emb = await embedOne("Relay is the multi-CDN routing layer");
  await createFact({
    factId: "fact-relay-1",
    text: "Relay is the multi-CDN routing layer",
    concerns: [{ label: "System", id: "system-relay" }],
    extractedFrom: { docId: "doc-1" },
    embedding: emb,
  });
}

function makeRequest(token: string, body: any, path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      cookie: `${SESSION_COOKIE}=${token}`,
    },
    body: JSON.stringify(body),
  });
}

async function readSSE(res: Response): Promise<{ finalFrame: any }> {
  if (!res.body) return { finalFrame: null };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalFrame: any = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        try {
          const event = JSON.parse(line.slice(6));
          if (event.type === "final") finalFrame = event;
        } catch { /* skip */ }
      }
    }
  }
  return { finalFrame };
}

describe("escalation weaving (integration)", () => {
  let adminToken: string;
  let marcusToken: string;
  let sessionId: string;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await seedWeavingWorld();

    adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
    marcusToken = await signSession({ userId: "marcus", role: "expert", email: "marcus@marquee.demo" });

    // Install fake interviewer fixtures (enough for 6+ turns)
    installFakeFixtures({
      interviewer: Array.from({ length: 20 }, (_, i) =>
        `What breaks in Relay when the primary CDN goes down? (variant ${i})`,
      ),
    });

    // Seed a queued escalation for Marcus from Jamie
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    // Clean up any existing questions from previous runs
    db.prepare(`DELETE FROM questions WHERE id IN ('q-weave-1')`).run();
    db.prepare(
      `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, ?, 'queued', ?)`,
    ).run("q-weave-1", "What happens when Relay picks a bad CDN path?", "jamie", "marcus", new Date().toISOString());

    // Ensure Marcus's profile has graph_person_id
    const marcus = await appdata.getProfileById("marcus");
    if (marcus && !marcus.graph_person_id) {
      await appdata.upsertProfile({ ...marcus, graph_person_id: "person-marcus" });
    }

    // Create session
    const createReq = makeRequest(adminToken, {
      title: "Weaving Test",
      kind: "legacy",
      giverUserId: "marcus",
      projectKey: "video-delivery",
      memberUserIds: [],
    }, "/api/sessions");
    const createRes = await createSession(createReq);
    sessionId = (await createRes.json()).session.id;

    // Start session (consume the SSE stream to ensure it completes)
    const startReq = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/start`);
    const startRes = await startSession(startReq, { params: Promise.resolve({ id: sessionId }) });
    await readSSE(startRes);
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("escalation is asked by turn 4 at the latest (weaving rule)", async () => {
    const appdata = await getAppData();
    const db = (appdata as any).getDb();

    // Check if the opening turn (turn 0) already asked the escalation
    // (escalation has base priority 100, highest at opening)
    const openingTurn = db.prepare(
      `SELECT candidate_type FROM transcript_turns WHERE session_id = ? AND speaker = 'agent' ORDER BY created_at ASC LIMIT 1`,
    ).get(sessionId) as any;

    let escalationAsked = openingTurn?.candidate_type === "escalation";

    // If not asked on opening, send turns 1-4
    for (let i = 0; i < 4 && !escalationAsked; i++) {
      const req = makeRequest(marcusToken, {
        text: `Relay does CDN steering with health checks. Turn ${i + 1}.`,
      }, `/api/sessions/${sessionId}/turns`);
      const res = await postTurn(req, { params: Promise.resolve({ id: sessionId }) });
      expect(res.status).toBe(200);
      const { finalFrame } = await readSSE(res);

      if (finalFrame?.candidateType === "escalation") {
        escalationAsked = true;
      }
    }

    expect(escalationAsked).toBe(true);
  }, 30000);

  it("turn header candidateType: escalation when escalation is selected", async () => {
    // Check the transcript for at least one agent turn with candidate_type 'escalation'
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    const turns = db.prepare(
      `SELECT candidate_type FROM transcript_turns WHERE session_id = ? AND speaker = 'agent' AND candidate_type = 'escalation'`,
    ).all(sessionId);
    expect(turns.length).toBeGreaterThanOrEqual(1);
  });

  it("question status updated to 'asked' after escalation is asked", async () => {
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    const q = db.prepare(`SELECT status FROM questions WHERE id = 'q-weave-1'`).get();
    expect(q.status).toBe("asked");
  });
});
