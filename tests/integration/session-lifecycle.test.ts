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
import { POST as createSession } from "@/app/api/sessions/route";
import { POST as startSession } from "@/app/api/sessions/[id]/start/route";
import { POST as endSession } from "@/app/api/sessions/[id]/end/route";
import { POST as postTurn } from "@/app/api/sessions/[id]/turns/route";
import { GET as getSession } from "@/app/api/sessions/[id]/route";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { getAppData, _resetAppData } from "@/lib/appdata/port";
import { installFakeFixtures, _resetLlmClient } from "@/lib/llm";

async function seedInterviewWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb', status: 'departing' })");
  await writeQuery("MERGE (p:Person { id: 'person-jamie', name: 'Jamie Torres', status: 'active' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (s:System { id: 'system-showrunner', name: 'Showrunner' })");

  // Marcus OWNS Relay + Showrunner
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-showrunner' }) MERGE (p)-[:OWNS]->(s)");

  // A gap for the project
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

function makeGetRequest(token: string, path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "GET",
    headers: {
      cookie: `${SESSION_COOKIE}=${token}`,
    },
  });
}

async function readSSE(res: Response): Promise<{ tokens: string[]; finalFrame: any }> {
  if (!res.body) return { tokens: [], finalFrame: null };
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
  return { tokens, finalFrame };
}

describe("session lifecycle (integration)", () => {
  let adminToken: string;
  let marcusToken: string;
  let jamieToken: string;
  let sessionId: string;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await seedInterviewWorld();

    adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
    marcusToken = await signSession({ userId: "marcus", role: "expert", email: "marcus@marquee.demo" });
    jamieToken = await signSession({ userId: "jamie", role: "receiver", email: "jamie@marquee.demo" });

    // Install fake interviewer fixtures (need enough for opening + 3 turns + extra)
    installFakeFixtures({
      interviewer: Array.from({ length: 20 }, (_, i) =>
        `What breaks in Relay when the primary CDN goes down? (variant ${i})`,
      ),
    });

    // Ensure Marcus's profile has graph_person_id set
    const appdata = await getAppData();
    // Isolation: clear questions leaked from other suites (e.g. escalation-weaving's
    // q-weave-1) — the opening-message assertion requires no queued escalations,
    // otherwise the scorer correctly picks escalation (100) over gap (60).
    (appdata as any).getDb().prepare(`DELETE FROM questions`).run();
    const marcus = await appdata.getProfileById("marcus");
    if (marcus && !marcus.graph_person_id) {
      await appdata.upsertProfile({ ...marcus, graph_person_id: "person-marcus" });
    }
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("admin creates a session for Marcus", async () => {
    const req = makeRequest(adminToken, {
      title: "Marcus KT — Relay & Showrunner",
      kind: "legacy",
      giverUserId: "marcus",
      projectKey: "video-delivery",
      memberUserIds: ["jamie"],
    }, "/api/sessions");
    const res = await createSession(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.session.id).toBeDefined();
    expect(data.session.status).toBe("scheduled");
    expect(data.session.giver_user_id).toBe("marcus");
    sessionId = data.session.id;
  });

  it("Marcus starts the session → streamed opening message", async () => {
    const req = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/start`);
    const res = await startSession(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);
    const { tokens, finalFrame } = await readSSE(res);
    expect(tokens.length).toBeGreaterThan(0);
    expect(finalFrame).toBeDefined();
    expect(finalFrame.candidateType).toBe("gap");
    expect(finalFrame.text).toContain("Relay");
  });

  it("session status is active in appdata after start", async () => {
    const appdata = await getAppData();
    const row = (appdata as any).getDb().prepare("SELECT * FROM kt_sessions WHERE id = ?").get(sessionId);
    expect(row.status).toBe("active");
  });

  it("KTSession node mirrored to graph with status active", async () => {
    const nodes = await readQuery<{ status: string }>(
      "MATCH (s:KTSession { id: $sid }) RETURN s.status AS status",
      { sid: sessionId },
    );
    expect(nodes.length).toBe(1);
    expect(nodes[0].status).toBe("active");
  });

  it("3 turns persist with correct speaker and order", async () => {
    // Turn 1: expert says something
    const req1 = makeRequest(marcusToken, { text: "Relay steers between multiple CDNs." }, `/api/sessions/${sessionId}/turns`);
    const res1 = await postTurn(req1, { params: Promise.resolve({ id: sessionId }) });
    expect(res1.status).toBe(200);
    await readSSE(res1);

    // Turn 2: expert says something else
    const req2 = makeRequest(marcusToken, { text: "Showrunner handles the scheduling." }, `/api/sessions/${sessionId}/turns`);
    const res2 = await postTurn(req2, { params: Promise.resolve({ id: sessionId }) });
    expect(res2.status).toBe(200);
    await readSSE(res2);

    // Turn 3: expert says something
    const req3 = makeRequest(marcusToken, { text: "The CDN steering logic is the tricky part." }, `/api/sessions/${sessionId}/turns`);
    const res3 = await postTurn(req3, { params: Promise.resolve({ id: sessionId }) });
    expect(res3.status).toBe(200);
    await readSSE(res3);

    // Verify transcript_turns
    const appdata = await getAppData();
    const turns = (appdata as any).getDb().prepare(
      "SELECT speaker, text FROM transcript_turns WHERE session_id = ? ORDER BY created_at ASC",
    ).all(sessionId);
    // 1 opening agent + 3 expert + 3 agent = 7
    expect(turns.length).toBe(7);
    expect(turns[0].speaker).toBe("agent"); // opening
    expect(turns[1].speaker).toBe("expert");
    expect(turns[2].speaker).toBe("agent");
    expect(turns[3].speaker).toBe("expert");
    expect(turns[4].speaker).toBe("agent");
    expect(turns[5].speaker).toBe("expert");
    expect(turns[6].speaker).toBe("agent");
  });

  it("Marcus ends the session → processed + summary stub", async () => {
    const req = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/end`);
    const res = await endSession(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.summary).toBeDefined();
    expect(data.summary.factsCaptured).toEqual([]);
    expect(data.summary.gapsFilled).toBe(0);
  });

  it("session status is processed in appdata after end", async () => {
    const appdata = await getAppData();
    const row = (appdata as any).getDb().prepare("SELECT * FROM kt_sessions WHERE id = ?").get(sessionId);
    expect(row.status).toBe("processed");
  });

  it("Jamie (non-giver) cannot start Marcus's session → 403", async () => {
    // Create a new session for Marcus
    const createReq = makeRequest(adminToken, {
      title: "Another session",
      kind: "live",
      giverUserId: "marcus",
      projectKey: "video-delivery",
      memberUserIds: ["jamie"],
    }, "/api/sessions");
    const createRes = await createSession(createReq);
    const newSessionId = (await createRes.json()).session.id;

    // Jamie tries to start it
    const req = makeRequest(jamieToken, {}, `/api/sessions/${newSessionId}/start`);
    const res = await startSession(req, { params: Promise.resolve({ id: newSessionId }) });
    expect(res.status).toBe(403);
  });

  it("admin can view any session → 200", async () => {
    const req = makeGetRequest(adminToken, `/api/sessions/${sessionId}`);
    const res = await getSession(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.session.id).toBe(sessionId);
    expect(data.turns).toBeDefined();
    expect(data.turns.length).toBeGreaterThan(0);
  });
});
