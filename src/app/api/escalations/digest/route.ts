import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { writeQuery } from "@/lib/graph";
import { assembleDigest, type QueuedQuestion } from "@/lib/interview/digest";

export const runtime = "nodejs";

/**
 * GET /api/escalations/digest — expert's daily digest (D8.3).
 * Returns grouped queued questions for the hero card.
 */
export async function GET(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  const rows = db.prepare(
    `SELECT q.id, q.text, q.asker_user_id, q.created_at,
            p.name AS asker_name, p.avatar_url AS asker_avatar_url
     FROM questions q
     LEFT JOIN profiles p ON q.asker_user_id = p.user_id
     WHERE q.routed_to_user_id = ? AND q.status = 'queued'
     ORDER BY q.created_at ASC`,
  ).all(session.userId) as Array<{
    id: string; text: string; asker_user_id: string; created_at: string;
    asker_name: string; asker_avatar_url: string | null;
  }>;

  const questions: QueuedQuestion[] = rows.map((r) => ({
    id: r.id,
    text: r.text,
    askerUserId: r.asker_user_id,
    askerName: r.asker_name ?? "Unknown",
    askerAvatarUrl: r.asker_avatar_url,
    createdAt: r.created_at,
  }));

  const digest = assembleDigest(questions);
  return NextResponse.json({ digest });
}

/**
 * POST /api/escalations/digest — expert starts a digest session (D8.3).
 * Creates a `digest` KTSession whose planner queue is exactly the queued
 * questions routed to this expert. The session's planner context will
 * contain only escalation candidates (no gaps/follow-ups leak in as the
 * initial queue — they can appear later via natural weaving).
 */
export async function POST(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  // Load queued questions for this expert
  const rows = db.prepare(
    `SELECT q.id, q.text, q.asker_user_id, q.created_at,
            p.name AS asker_name
     FROM questions q
     LEFT JOIN profiles p ON q.asker_user_id = p.user_id
     WHERE q.routed_to_user_id = ? AND q.status = 'queued'
     ORDER BY q.created_at ASC`,
  ).all(session.userId) as Array<{
    id: string; text: string; asker_user_id: string; created_at: string;
    asker_name: string;
  }>;

  if (rows.length === 0) {
    return NextResponse.json({ error: "no queued questions to digest" }, { status: 409 });
  }

  // Determine the project key from the expert's profile or default
  const profile = await appdata.getProfileById(session.userId);
  const projectKey = "video-delivery"; // demo project
  const sessionId = `digest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  const title = `Digest — ${rows.length} question${rows.length > 1 ? "s" : ""}`;

  // Create the digest session
  db.prepare(
    `INSERT INTO kt_sessions (id, title, kind, status, giver_user_id, project_key, held_at, graph_session_id)
     VALUES (?, ?, 'digest', 'scheduled', ?, ?, ?, ?)`,
  ).run(sessionId, title, session.userId, projectKey, now, sessionId);

  // Add giver as member
  db.prepare(`INSERT OR IGNORE INTO session_members (session_id, user_id) VALUES (?, ?)`).run(sessionId, session.userId);

  // Create graph KTSession node
  await writeQuery(
    `CREATE (s:KTSession { id: $id, title: $title, kind: 'digest', status: 'scheduled',
                          projectKey: $projectKey, heldAt: $heldAt })`,
    { id: sessionId, title, projectKey, heldAt: now },
  );

  // Link KTSession to giver
  if (profile?.graph_person_id) {
    await writeQuery(
      `MATCH (s:KTSession { id: $sid }), (p:Person { id: $pid })
       MERGE (p)-[:GIVES]->(s)`,
      { sid: sessionId, pid: profile.graph_person_id },
    );
  }

  // Link KTSession to Project
  await writeQuery(
    `MATCH (s:KTSession { id: $sid }), (pr:Project { id: $pkey })
     MERGE (s)-[:FOR_PROJECT]->(pr)`,
    { sid: sessionId, pkey: projectKey },
  );

  const row = db.prepare(`SELECT * FROM kt_sessions WHERE id = ?`).get(sessionId);
  return NextResponse.json({ session: row }, { status: 201 });
}
