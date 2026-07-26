import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";

export const runtime = "nodejs";

/**
 * GET /api/notifications — returns unread notifications for the current user.
 * Used by the Ask Portal client to poll for resolution notifications (D8.4).
 */
export async function GET(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  const rows = db.prepare(
    `SELECT n.*, p.name AS sender_name
     FROM notifications n
     LEFT JOIN questions q ON JSON_EXTRACT(n.payload_json, '$.citation') IS NOT NULL
     LEFT JOIN profiles p ON q.asker_user_id = p.user_id
     WHERE n.user_id = ? AND n.read_at IS NULL
     ORDER BY n.created_at DESC`,
  ).all(session.userId) as Array<any>;

  // Parse the payload JSON for the client
  const notifications = rows.map((r) => {
    let payload: any = {};
    try { payload = JSON.parse(r.payload_json); } catch { /* skip */ }
    return {
      id: r.id,
      kind: r.kind,
      payload,
      createdAt: r.created_at,
      readAt: r.read_at,
    };
  });

  return NextResponse.json({ notifications });
}
