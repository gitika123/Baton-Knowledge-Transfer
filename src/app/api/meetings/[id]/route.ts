import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getMeetingBot } from "@/lib/niche/meetings";

export const runtime = "nodejs";

/** GET /api/meetings/{id} — poll a bot's live status for the "join meeting" UI. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  try {
    const bot = await getMeetingBot(id);
    return NextResponse.json({ bot });
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? "could not fetch bot status" }, { status: 502 });
  }
}
