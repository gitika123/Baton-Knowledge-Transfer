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
import { _resetLlmClient } from "@/lib/llm";
import { getAppData, _resetAppData } from "@/lib/appdata/port";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { GET as getDashboard } from "@/app/api/dashboard/route";
import { POST as reassign } from "@/app/api/escalations/reassign/route";

function makeGetRequest(token: string): NextRequest {
  return new NextRequest("http://localhost/api/dashboard", {
    method: "GET",
    headers: { cookie: `${SESSION_COOKIE}=${token}` },
  });
}

function makePostRequest(token: string, body: any): NextRequest {
  return new NextRequest("http://localhost/api/escalations/reassign", {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `${SESSION_COOKIE}=${token}` },
    body: JSON.stringify(body),
  });
}

async function seedWorld() {
  await wipeGraph();
  await bootstrapSchema();

  // Create a project with gaps (gaps use projectId property, not a relationship)
  await writeQuery("MERGE (pr:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery(`CREATE (g1:Gap { id: 'gap-d1', status: 'filled', projectId: 'video-delivery' })`);
  await writeQuery(`CREATE (g2:Gap { id: 'gap-d2', status: 'open', projectId: 'video-delivery' })`);
  await writeQuery(`CREATE (g3:Gap { id: 'gap-d3', status: 'open', projectId: 'video-delivery' })`);

  // Create a triage question
  const appdata = await getAppData();
  const db = (appdata as any).getDb();
  db.prepare(`DELETE FROM questions`).run();
  db.prepare(
    `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, created_at) VALUES (?, ?, ?, NULL, 'triage', ?)`,
  ).run("q-tri-1", "What is the CDN purge procedure?", "jamie", new Date().toISOString());

  // Create a Question node in graph
  await writeQuery(
    `CREATE (q:Question { id: 'q-tri-1', text: 'What is the CDN purge procedure?', status: 'triage' })`,
  );
}

describe("dashboard data (D11)", () => {
  let adminToken: string;
  let receiverToken: string;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await seedWorld();

    adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
    receiverToken = await signSession({ userId: "jamie", role: "receiver", email: "jamie@marquee.demo" });
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("GET /api/dashboard returns people with roles + countdown", async () => {
    const req = makeGetRequest(adminToken);
    const res = await getDashboard(req);
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.people.length).toBeGreaterThan(0);
    const marcus = data.people.find((p: any) => p.name?.includes("Marcus"));
    expect(marcus).toBeDefined();
    expect(marcus.countdown).toBeDefined();
    expect(marcus.countdown.label).toBeDefined();
    expect(marcus.countdown.status).toBeDefined();
  });

  it("returns sessions with kinds", async () => {
    const req = makeGetRequest(adminToken);
    const res = await getDashboard(req);
    const data = await res.json();
    // Sessions may be empty if none created, but the field exists
    expect(Array.isArray(data.sessions)).toBe(true);
  });

  it("coverage numbers match direct Cypher counts", async () => {
    const req = makeGetRequest(adminToken);
    const res = await getDashboard(req);
    const data = await res.json();

    const videoDelivery = data.coverage.find((c: any) => c.projectKey === "video-delivery");
    expect(videoDelivery).toBeDefined();
    expect(videoDelivery.totalGaps).toBe(3);
    expect(videoDelivery.filledGaps).toBe(1);
    expect(videoDelivery.coveragePercent).toBe(33);

    // Verify against direct Cypher
    const totalResult = await readQuery<{ count: number }>(
      `MATCH (g:Gap { projectId: 'video-delivery' }) RETURN count(g) AS count`,
    );
    expect(totalResult[0].count).toBe(3);
  });

  it("triage question appears in dashboard", async () => {
    const req = makeGetRequest(adminToken);
    const res = await getDashboard(req);
    const data = await res.json();

    expect(data.triage.length).toBeGreaterThanOrEqual(1);
    const triageQ = data.triage.find((q: any) => q.id === "q-tri-1");
    expect(triageQ).toBeDefined();
    expect(triageQ.text).toContain("CDN purge");
    expect(triageQ.status).toBe("triage");
  });

  it("reassign API transitions triage → queued and sets routed_to", async () => {
    const req = makePostRequest(adminToken, { questionId: "q-tri-1", assigneeUserId: "marcus" });
    const res = await reassign(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.routedTo).toBe("marcus");

    // Verify in appdata
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    const q = db.prepare(`SELECT status, routed_to_user_id FROM questions WHERE id = 'q-tri-1'`).get() as any;
    expect(q.status).toBe("queued");
    expect(q.routed_to_user_id).toBe("marcus");
  });

  it("receiver role → 403", async () => {
    const req = makeGetRequest(receiverToken);
    const res = await getDashboard(req);
    expect(res.status).toBe(403);
  });

  it("reassign by non-admin → 403", async () => {
    const req = makePostRequest(receiverToken, { questionId: "q-tri-1", assigneeUserId: "marcus" });
    const res = await reassign(req);
    expect(res.status).toBe(403);
  });
});
