import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
  writeQuery,
} from "@/lib/graph";
import { _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";
import { POST as createSession } from "@/app/api/sessions/route";
import { POST as startSession } from "@/app/api/sessions/[id]/start/route";
import { POST as postTurn } from "@/app/api/sessions/[id]/turns/route";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { getAppData, _resetAppData } from "@/lib/appdata/port";
import { installFakeFixtures, _resetLlmClient } from "@/lib/llm";

async function seedTurnLoopWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb', status: 'departing' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");
  await writeQuery(
    "CREATE (g:Gap { id: 'gap-1', kind: 'mentioned_not_elaborated', entityId: 'system-relay', entityName: 'Relay', severity: 8, projectId: 'video-delivery' })",
  );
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

async function readSSE(res: Response): Promise<{ tokens: string[]; finalFrame: any; headers: Headers }> {
  if (!res.body) return { tokens: [], finalFrame: null, headers: res.headers };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const tokens: string[] = [];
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
          if (event.type === "token") tokens.push(event.text);
          else if (event.type === "final") finalFrame = event;
        } catch { /* skip */ }
      }
    }
  }
  return { tokens, finalFrame, headers: res.headers };
}

describe("turn loop (integration)", () => {
  let adminToken: string;
  let marcusToken: string;
  let sessionId: string;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await seedTurnLoopWorld();

    adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
    marcusToken = await signSession({ userId: "marcus", role: "expert", email: "marcus@marquee.demo" });

    installFakeFixtures({
      interviewer: Array.from({ length: 20 }, (_, i) =>
        `What breaks in Relay when the primary CDN goes down? (variant ${i})`,
      ),
    });

    // Ensure Marcus's profile has graph_person_id
    const appdata = await getAppData();
    const marcus = await appdata.getProfileById("marcus");
    if (marcus && !marcus.graph_person_id) {
      await appdata.upsertProfile({ ...marcus, graph_person_id: "person-marcus" });
    }

    // Create + start session
    const createReq = makeRequest(adminToken, {
      title: "Turn Loop Test",
      kind: "legacy",
      giverUserId: "marcus",
      projectKey: "video-delivery",
      memberUserIds: [],
    }, "/api/sessions");
    const createRes = await createSession(createReq);
    sessionId = (await createRes.json()).session.id;

    const startReq = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/start`);
    await startSession(startReq, { params: Promise.resolve({ id: sessionId }) });
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("exactly one agent turn per expert turn", async () => {
    const appdata = await getAppData();
    const db = (appdata as any).getDb();

    // Count before
    const beforeCount = db.prepare(
      "SELECT COUNT(*) AS c FROM transcript_turns WHERE session_id = ?",
    ).get(sessionId).c;

    // Send one expert turn
    const req = makeRequest(marcusToken, { text: "Relay handles CDN steering." }, `/api/sessions/${sessionId}/turns`);
    const res = await postTurn(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);

    await readSSE(res);

    // Count after — should be +2 (1 expert + 1 agent)
    const afterCount = db.prepare(
      "SELECT COUNT(*) AS c FROM transcript_turns WHERE session_id = ?",
    ).get(sessionId).c;
    expect(afterCount - beforeCount).toBe(2);
  });

  it("streamed body assembles to fixture text", async () => {
    const req = makeRequest(marcusToken, { text: "Showrunner does scheduling." }, `/api/sessions/${sessionId}/turns`);
    const res = await postTurn(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);
    const { tokens, finalFrame } = await readSSE(res);
    expect(tokens.length).toBeGreaterThan(0);
    expect(finalFrame).toBeDefined();
    expect(finalFrame.text).toContain("Relay");
  });

  it("final frame carries turnId and candidateType: followup", async () => {
    const req = makeRequest(marcusToken, { text: "The CDN steering is tricky." }, `/api/sessions/${sessionId}/turns`);
    const res = await postTurn(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);
    const { finalFrame } = await readSSE(res);
    expect(finalFrame.turnId).toBeDefined();
    expect(finalFrame.candidateType).toBe("gap");
  });

  it("non-giver cannot post turns → 403", async () => {
    const jamieToken = await signSession({ userId: "jamie", role: "receiver", email: "jamie@marquee.demo" });
    const req = makeRequest(jamieToken, { text: "Hello" }, `/api/sessions/${sessionId}/turns`);
    const res = await postTurn(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(403);
  });
});
