import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { writeQuery, readQuery } from "@/lib/graph";

export const runtime = "nodejs";

/**
 * POST /api/sessions/{id}/facts/{factId}/flag — giver flags a captured fact
 * (D6.5, D10). Sets Fact.status = 'flagged' → excluded from retrieval (D7.1
 * filter) and from future planner relevance. Flagged facts remain visible in
 * the session summary with their flag state.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; factId: string }> },
) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id: sessionId, factId } = await params;
  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  const row = db.prepare(`SELECT * FROM kt_sessions WHERE id = ?`).get(sessionId) as any;
  if (!row) {
    return NextResponse.json({ error: "session not found" }, { status: 404 });
  }

  // Only the giver can flag facts in their session
  if (row.giver_user_id !== session.userId) {
    return NextResponse.json({ error: "forbidden — only the giver can flag facts" }, { status: 403 });
  }

  // Verify the fact was captured in this session (provenance gate)
  const owned = await readQuery<{ id: string }>(
    `MATCH (f:Fact { id: $factId })-[:EXTRACTED_FROM]->(s:KTSession { id: $sessionId })
     RETURN f.id AS id`,
    { factId, sessionId },
  );
  if (owned.length === 0) {
    return NextResponse.json({ error: "fact not found in this session" }, { status: 404 });
  }

  await writeQuery(`MATCH (f:Fact { id: $factId }) SET f.status = 'flagged'`, { factId });

  return NextResponse.json({ ok: true, factId, status: "flagged" });
}
