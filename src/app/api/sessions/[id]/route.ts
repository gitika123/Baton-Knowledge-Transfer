import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";

export const runtime = "nodejs";

/**
 * GET /api/sessions/{id} — view a session + its transcript.
 * Giver, members, and admins can view.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id: sessionId } = await params;
  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  const row = db.prepare(`SELECT * FROM kt_sessions WHERE id = ?`).get(sessionId) as any;
  if (!row) {
    return NextResponse.json({ error: "session not found" }, { status: 404 });
  }

  // Session-scoped auth: giver, members, or admin can view
  const isGiver = row.giver_user_id === session.userId;
  const isAdmin = session.role === "admin";
  const isMember = db.prepare(
    `SELECT 1 FROM session_members WHERE session_id = ? AND user_id = ?`,
  ).get(sessionId, session.userId);

  if (!isGiver && !isAdmin && !isMember) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const turns = db.prepare(
    `SELECT * FROM transcript_turns WHERE session_id = ? ORDER BY created_at ASC`,
  ).all(sessionId);

  return NextResponse.json({ session: row, turns });
}
