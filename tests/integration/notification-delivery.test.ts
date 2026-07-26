import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
} from "@/lib/graph";
import { _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";
import { _resetLlmClient } from "@/lib/llm";
import { getAppData, _resetAppData } from "@/lib/appdata/port";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { GET as getNotifications } from "@/app/api/notifications/route";
import { POST as markRead } from "@/app/api/notifications/[id]/read/route";

function makeGetRequest(token: string, path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "GET",
    headers: { cookie: `${SESSION_COOKIE}=${token}` },
  });
}

function makePostRequest(token: string, body: any, path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `${SESSION_COOKIE}=${token}` },
    body: JSON.stringify(body),
  });
}

describe("notification delivery", () => {
  let jamieToken: string;
  let marcusToken: string;
  let notifId: string;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    _resetLlmClient();
    await wipeGraph();
    await bootstrapSchema();

    jamieToken = await signSession({ userId: "jamie", role: "receiver", email: "jamie@marquee.demo" });
    marcusToken = await signSession({ userId: "marcus", role: "expert", email: "marcus@marquee.demo" });

    // Seed a notification for Jamie
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    db.prepare(`DELETE FROM notifications`).run();
    db.prepare(`DELETE FROM questions`).run();

    // Create a question that was resolved
    db.prepare(
      `INSERT INTO questions (id, text, asker_user_id, routed_to_user_id, status, answer_fact_graph_id, created_at, resolved_at) VALUES (?, ?, ?, ?, 'resolved', ?, ?, ?)`,
    ).run("q-nd-1", "How does Relay handle failover?", "jamie", "marcus", "fact-nd-1", new Date().toISOString(), new Date().toISOString());

    notifId = `notif-nd-${Date.now()}`;
    const payload = JSON.stringify({
      questionText: "How does Relay handle failover?",
      answerText: "Relay steers to backup CDN on health check failure",
      citation: "fact-nd-1",
      factQuote: "steers to backup CDN on health check failure",
    });
    db.prepare(
      `INSERT INTO notifications (id, user_id, kind, payload_json, created_at) VALUES (?, ?, 'escalation_resolved', ?, ?)`,
    ).run(notifId, "jamie", payload, new Date().toISOString());
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("GET /api/notifications returns Jamie's notification", async () => {
    const req = makeGetRequest(jamieToken, "/api/notifications");
    const res = await getNotifications(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.notifications.length).toBeGreaterThanOrEqual(1);
    const notif = data.notifications.find((n: any) => n.id === notifId);
    expect(notif).toBeDefined();
    expect(notif.kind).toBe("escalation_resolved");
    expect(notif.payload.questionText).toContain("failover");
    expect(notif.payload.answerText).toContain("backup CDN");
  });

  it("GET /api/notifications does NOT return notifications for other users", async () => {
    const req = makeGetRequest(marcusToken, "/api/notifications");
    const res = await getNotifications(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    const notif = data.notifications.find((n: any) => n.id === notifId);
    expect(notif).toBeUndefined();
  });

  it("POST /api/notifications/{id}/read marks as read + sets question status to delivered", async () => {
    const req = makePostRequest(jamieToken, {}, `/api/notifications/${notifId}/read`);
    const res = await markRead(req, { params: Promise.resolve({ id: notifId }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.readAt).toBeDefined();

    // Notification is no longer returned (read_at is set)
    const getReq = makeGetRequest(jamieToken, "/api/notifications");
    const getRes = await getNotifications(getReq);
    const getData = await getRes.json();
    const notif = getData.notifications.find((n: any) => n.id === notifId);
    expect(notif).toBeUndefined();

    // Question status updated to 'delivered'
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    const q = db.prepare(`SELECT status FROM questions WHERE id = 'q-nd-1'`).get() as any;
    expect(q.status).toBe("delivered");
  });

  it("POST /api/notifications/{id}/read by wrong user → 403", async () => {
    // Create another notification for Jamie
    const appdata = await getAppData();
    const db = (appdata as any).getDb();
    const notifId2 = `notif-nd2-${Date.now()}`;
    db.prepare(
      `INSERT INTO notifications (id, user_id, kind, payload_json, created_at) VALUES (?, ?, 'escalation_resolved', ?, ?)`,
    ).run(notifId2, "jamie", JSON.stringify({ questionText: "test", answerText: "test", citation: "test" }), new Date().toISOString());

    // Marcus tries to mark Jamie's notification
    const req = makePostRequest(marcusToken, {}, `/api/notifications/${notifId2}/read`);
    const res = await markRead(req, { params: Promise.resolve({ id: notifId2 }) });
    expect(res.status).toBe(403);
  });
});
