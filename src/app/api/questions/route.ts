import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getAppData } from "@/lib/appdata/port";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const appdata = await getAppData();
  const questions = (appdata as any).getDb().prepare(
    `SELECT id, text, status, created_at FROM questions WHERE asker_user_id = ? ORDER BY created_at DESC LIMIT 20`,
  ).all(session.userId) as Array<{ id: string; text: string; status: string; created_at: string }>;

  return NextResponse.json({ questions });
}
