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
import { POST as createSession } from "@/app/api/sessions/route";
import { POST as startSession } from "@/app/api/sessions/[id]/start/route";
import { POST as postTurn } from "@/app/api/sessions/[id]/turns/route";
import { POST as endSession } from "@/app/api/sessions/[id]/end/route";
import { POST as flagFact } from "@/app/api/sessions/[id]/facts/[factId]/flag/route";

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
  await writeQuery("MERGE (p:Person { id: 'person-marcus', name: 'Marcus Webb', status: 'departing' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MATCH (p:Person { id: 'person-marcus' }), (s:System { id: 'system-relay' }) MERGE (p)-[:OWNS]->(s)");
  // A gap for the project
  await writeQuery(
    "CREATE (g:Gap { id: 'gap-sum-1', kind: 'mentioned_not_elaborated', entityId: 'system-relay', entityName: 'Relay', severity: 8, projectId: 'video-delivery' })",
  );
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

describe("session summary + flagging", () => {
  let adminToken: string;
  let marcusToken: string;
  let jamieToken: string;
  let sessionId: string;
  let capturedFactId: string | null = null;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await seedWorld();

    adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
    marcusToken = await signSession({ userId: "marcus", role: "expert", email: "marcus@marquee.demo" });
    jamieToken = await signSession({ userId: "jamie", role: "receiver", email: "jamie@marquee.demo" });

    installFakeFixtures({
      interviewer: Array.from({ length: 20 }, (_, i) => `What breaks in Relay? (variant ${i})`),
      "extract-live": [
        liveExtractionJson([
          { text: "Relay uses health checks to steer between CDNs", verbatimQuote: "uses health checks to steer between CDNs", concerns: [{ name: "Relay", kind: "System" }] },
        ]),
        liveExtractionJson([
          { text: "Relay cache purges should never run during an event", verbatimQuote: "never run during an event", concerns: [{ name: "Relay", kind: "System" }] },
        ]),
      ],
      "judge-contra": [JSON.stringify({ contradicts: false, reason: "no contradiction" })],
    });

    const appdata = await getAppData();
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
      title: "Summary Test Session",
      kind: "legacy",
      giverUserId: "marcus",
      projectKey: "video-delivery",
      memberUserIds: ["jamie"],
    }, "/api/sessions");
    const res = await createSession(req);
    expect(res.status).toBe(201);
    sessionId = (await res.json()).session.id;
  });

  it("Marcus starts the session", async () => {
    const req = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/start`);
    const res = await startSession(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);
    await readSSE(res);
  });

  it("Marcus sends a turn → facts are captured with +N chip event", async () => {
    const req = makeRequest(marcusToken, { text: "Relay uses health checks to steer between CDNs." }, `/api/sessions/${sessionId}/turns`);
    const res = await postTurn(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);
    const events = await readSSE(res);
    const factsEvent = events.find((e) => e.type === "facts");
    expect(factsEvent).toBeDefined();
    expect(factsEvent.factCount).toBeGreaterThan(0);
    expect(factsEvent.facts).toBeDefined();
    capturedFactId = factsEvent.facts[0].id;
  }, 30000);

  it("Marcus ends the session → real summary with captured facts", async () => {
    const req = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/end`);
    const res = await endSession(req, { params: Promise.resolve({ id: sessionId }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.summary).toBeDefined();
    expect(data.summary.factsCaptured.length).toBeGreaterThan(0);
    expect(data.summary.gapsFilled).toBeGreaterThanOrEqual(0);
    // Each fact has id, text, quote
    for (const f of data.summary.factsCaptured) {
      expect(f.id).toBeDefined();
      expect(f.text.length).toBeGreaterThan(0);
      expect(f.quote.length).toBeGreaterThan(0);
    }
  }, 15000);

  it("Marcus can flag a captured fact → status flagged", async () => {
    expect(capturedFactId).toBeTruthy();
    const req = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/facts/${capturedFactId}/flag`);
    const res = await flagFact(req, { params: Promise.resolve({ id: sessionId, factId: capturedFactId! }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.status).toBe("flagged");

    // Verify in graph
    const rows = await readQuery<{ status: string }>(
      `MATCH (f:Fact { id: $fid }) RETURN f.status AS status`,
      { fid: capturedFactId! },
    );
    expect(rows[0].status).toBe("flagged");
  }, 15000);

  it("Jamie (non-giver) cannot flag facts → 403", async () => {
    // First send another turn to get a second fact
    const turnReq = makeRequest(marcusToken, { text: "Relay cache purges should never run during an event." }, `/api/sessions/${sessionId}/turns`);
    // Session is processed — turn will fail, but we can still test flag auth on the existing fact
    // Try to flag as Jamie
    const req = makeRequest(jamieToken, {}, `/api/sessions/${sessionId}/facts/${capturedFactId}/flag`);
    const res = await flagFact(req, { params: Promise.resolve({ id: sessionId, factId: capturedFactId! }) });
    expect(res.status).toBe(403);
  }, 15000);

  it("flagging a fact from a different session → 404", async () => {
    // Create a fact in a different session
    await writeQuery(`MERGE (s:KTSession { id: 'other-session' })`);
    await writeQuery(
      `CREATE (f:Fact { id: 'fact-other-1', text: 'other fact', embedding: [0.1, 0.2] })`,
    );
    await writeQuery(
      `MATCH (f:Fact { id: 'fact-other-1' }), (s:KTSession { id: 'other-session' }) CREATE (f)-[:EXTRACTED_FROM]->(s)`,
    );

    const req = makeRequest(marcusToken, {}, `/api/sessions/${sessionId}/facts/fact-other-1/flag`);
    const res = await flagFact(req, { params: Promise.resolve({ id: sessionId, factId: "fact-other-1" }) });
    expect(res.status).toBe(404);
  }, 15000);
});
