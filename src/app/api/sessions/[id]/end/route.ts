import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { writeQuery } from "@/lib/graph";
import { transition, isValidStatus } from "@/lib/interview/session-machine";
import { computeSessionSummary } from "@/lib/ingest/live-extract";
import { getConfig } from "@/config";
import { getScriptedSessionSummary } from "@/lib/demo/script";

export const runtime = "nodejs";

/**
 * POST /api/sessions/{id}/end — giver ends the session (D6.5, D10).
 * Transitions active → processed and returns the real summary:
 * { factsCaptured: [{id, text, quote}], gapsFilled, coverageDelta }.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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

  // Session-scoped auth: only the giver can end
  if (row.giver_user_id !== session.userId) {
    return NextResponse.json({ error: "forbidden — only the giver can end" }, { status: 403 });
  }

  // State transition
  if (!isValidStatus(row.status)) {
    return NextResponse.json({ error: "invalid session status" }, { status: 500 });
  }
  try {
    transition(row.status as any, "processed");
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 409 });
  }

  // Update appdata
  db.prepare(`UPDATE kt_sessions SET status = 'processed' WHERE id = ?`).run(sessionId);

  // Mirror to graph
  await writeQuery(
    `MATCH (s:KTSession { id: $sid }) SET s.status = 'processed'`,
    { sid: sessionId },
  );

  // DEMO_MODE: the scripted flow never writes real Fact/Gap nodes (kept
  // isolated from the graph by design), so the real summary would show
  // zeros — use the scripted equivalent instead (AGENTS.md hard rule #1 exception).
  const summary = getConfig().demo.mode
    ? getScriptedSessionSummary()
    : await computeSessionSummary(sessionId, row.project_key);

  return NextResponse.json({ summary });
}
