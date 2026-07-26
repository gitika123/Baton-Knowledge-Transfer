import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { writeQuery } from "@/lib/graph";
import { isValidKind } from "@/lib/interview/session-machine";

export const runtime = "nodejs";

const CreateSessionSchema = z.object({
  title: z.string().min(1),
  kind: z.string().refine((k) => isValidKind(k), "kind must be legacy|live|digest"),
  giverUserId: z.string().min(1),
  projectKey: z.string().min(1),
  memberUserIds: z.array(z.string()).default([]),
});

/**
 * POST /api/sessions — admin creates a session (D10).
 * Creates a kt_sessions row + session_members rows + graph KTSession node.
 */
export async function POST(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  let body;
  try {
    body = CreateSessionSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  // Admins create sessions for anyone; experts may create their own.
  if (session.role !== "admin" && !(session.role === "expert" && body.giverUserId === session.userId)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  // Verify the giver exists
  const giver = await appdata.getProfileById(body.giverUserId);
  if (!giver) {
    return NextResponse.json({ error: "giver not found" }, { status: 404 });
  }

  const sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();

  // Insert session row
  db.prepare(
    `INSERT INTO kt_sessions (id, title, kind, status, giver_user_id, project_key, held_at, graph_session_id)
     VALUES (?, ?, ?, 'scheduled', ?, ?, ?, ?)`,
  ).run(sessionId, body.title, body.kind, body.giverUserId, body.projectKey, now, sessionId);

  // Insert session members
  const insertMember = db.prepare(
    `INSERT OR IGNORE INTO session_members (session_id, user_id) VALUES (?, ?)`,
  );
  insertMember.run(sessionId, body.giverUserId);
  for (const memberId of body.memberUserIds) {
    insertMember.run(sessionId, memberId);
  }

  // Create graph KTSession node
  await writeQuery(
    `CREATE (s:KTSession { id: $id, title: $title, kind: $kind, status: 'scheduled',
                          projectKey: $projectKey, heldAt: $heldAt })`,
    { id: sessionId, title: body.title, kind: body.kind, projectKey: body.projectKey, heldAt: now },
  );

  // Link KTSession to giver (Person) via GIVER edge
  if (giver.graph_person_id) {
    await writeQuery(
      `MATCH (s:KTSession { id: $sid }), (p:Person { id: $pid })
       MERGE (p)-[:GIVES]->(s)`,
      { sid: sessionId, pid: giver.graph_person_id },
    );
  }

  // Link KTSession to Project
  await writeQuery(
    `MATCH (s:KTSession { id: $sid }), (pr:Project { id: $pkey })
     MERGE (s)-[:FOR_PROJECT]->(pr)`,
    { sid: sessionId, pkey: body.projectKey },
  );

  const row = db.prepare(`SELECT * FROM kt_sessions WHERE id = ?`).get(sessionId);
  return NextResponse.json({ session: row }, { status: 201 });
}

/**
 * GET /api/sessions — list sessions for the current user.
 * Experts see sessions they give; admins see all; members see sessions they're in.
 */
export async function GET(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  let rows: any[];
  if (session.role === "admin") {
    rows = db.prepare(
      `SELECT s.*, p.name AS giver_name
       FROM kt_sessions s
       LEFT JOIN profiles p ON s.giver_user_id = p.user_id
       ORDER BY s.held_at DESC`,
    ).all();
  } else {
    rows = db.prepare(
      `SELECT s.*, p.name AS giver_name
       FROM kt_sessions s
       LEFT JOIN profiles p ON s.giver_user_id = p.user_id
       JOIN session_members sm ON sm.session_id = s.id AND sm.user_id = ?
       ORDER BY s.held_at DESC`,
    ).all(session.userId);
  }

  return NextResponse.json({ sessions: rows });
}
