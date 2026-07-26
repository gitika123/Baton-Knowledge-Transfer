import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";

export const runtime = "nodejs";

/**
 * POST /api/notifications/{id}/read — mark a notification as read/delivered (D8.4).
 * Sets read_at timestamp. Also updates the associated question status to 'delivered'
 * if the notification is an escalation_resolved kind.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id: notifId } = await params;
  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  const notif = db.prepare(`SELECT * FROM notifications WHERE id = ?`).get(notifId) as any;
  if (!notif) {
    return NextResponse.json({ error: "notification not found" }, { status: 404 });
  }

  // Only the notification's owner can mark it read
  if (notif.user_id !== session.userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const now = new Date().toISOString();
  db.prepare(`UPDATE notifications SET read_at = ? WHERE id = ?`).run(now, notifId);

  // If escalation_resolved, also update the question status to 'delivered'
  if (notif.kind === "escalation_resolved") {
    try {
      const payload = JSON.parse(notif.payload_json);
      // Find the question by the citation factId or payload questionText
      if (payload.citation) {
        const question = db.prepare(
          `SELECT id FROM questions WHERE answer_fact_graph_id = ? AND asker_user_id = ?`,
        ).get(payload.citation, session.userId) as any;
        if (question) {
          db.prepare(`UPDATE questions SET status = 'delivered' WHERE id = ?`).run(question.id);
        }
      }
    } catch {
      // payload parse failure — non-fatal
    }
  }

  return NextResponse.json({ ok: true, readAt: now });
}
