import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";

export const runtime = "nodejs";

/**
 * GET /api/escalations — returns question rows + routing explanations.
 * Filters: ?assignee=me | ?asker=me
 */
export async function GET(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const appdata = await getAppData();
  const assignee = req.nextUrl.searchParams.get("assignee");
  const asker = req.nextUrl.searchParams.get("asker");

  let rows: any[];

  if (assignee === "me") {
    rows = (appdata as any).getDb().prepare(
      `SELECT q.*, p.name AS routed_to_name, p2.name AS asker_name
       FROM questions q
       LEFT JOIN profiles p ON q.routed_to_user_id = p.user_id
       LEFT JOIN profiles p2 ON q.asker_user_id = p2.user_id
       WHERE q.routed_to_user_id = ? AND q.status IN ('queued', 'asked', 'triage')
       ORDER BY q.created_at DESC`,
    ).all(session.userId);
  } else if (asker === "me") {
    rows = (appdata as any).getDb().prepare(
      `SELECT q.*, p.name AS routed_to_name
       FROM questions q
       LEFT JOIN profiles p ON q.routed_to_user_id = p.user_id
       WHERE q.asker_user_id = ?
       ORDER BY q.created_at DESC`,
    ).all(session.userId);
  } else {
    rows = (appdata as any).getDb().prepare(
      `SELECT q.*, p.name AS routed_to_name, p2.name AS asker_name
       FROM questions q
       LEFT JOIN profiles p ON q.routed_to_user_id = p.user_id
       LEFT JOIN profiles p2 ON q.asker_user_id = p2.user_id
       WHERE q.status IN ('queued', 'asked', 'triage')
       ORDER BY q.created_at DESC`,
    ).all();
  }

  return NextResponse.json({ escalations: rows });
}
