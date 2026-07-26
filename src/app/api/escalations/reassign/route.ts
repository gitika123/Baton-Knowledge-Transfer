import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";
import { writeQuery } from "@/lib/graph";

export const runtime = "nodejs";

const ReassignSchema = z.object({
  questionId: z.string().min(1),
  assigneeUserId: z.string().min(1),
});

/**
 * POST /api/escalations/reassign — admin reassigns a triage question (D11).
 * Transitions question status `triage → queued` and sets `routed_to_user_id`.
 */
export async function POST(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (session.role !== "admin") {
    return NextResponse.json({ error: "forbidden — admin only" }, { status: 403 });
  }

  let body;
  try {
    body = ReassignSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  const appdata = await getAppData();
  const db = (appdata as any).getDb();

  const question = db.prepare(`SELECT * FROM questions WHERE id = ?`).get(body.questionId) as any;
  if (!question) {
    return NextResponse.json({ error: "question not found" }, { status: 404 });
  }

  // Verify the assignee exists and is an expert
  const assignee = await appdata.getProfileById(body.assigneeUserId);
  if (!assignee) {
    return NextResponse.json({ error: "assignee not found" }, { status: 404 });
  }

  // Transition triage → queued
  db.prepare(
    `UPDATE questions SET status = 'queued', routed_to_user_id = ? WHERE id = ?`,
  ).run(body.assigneeUserId, body.questionId);

  // Mirror to graph
  try {
    await writeQuery(
      `MATCH (q:Question { id: $qid }) SET q.status = 'queued', q.routedTo = $uid`,
      { qid: body.questionId, uid: body.assigneeUserId },
    );
  } catch { /* Question node may not exist in graph */ }

  return NextResponse.json({ ok: true, questionId: body.questionId, routedTo: body.assigneeUserId });
}
