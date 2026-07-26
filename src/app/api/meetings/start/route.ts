import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readSession } from "@/lib/auth/request";
import { meetingsEnabled, estimateMeetingCost, startMeetingBot } from "@/lib/niche/meetings";

export const runtime = "nodejs";

const StartMeetingSchema = z.object({
  meetingUrl: z.string().url(),
  confirm: z.boolean().optional(),
  estimateMinutes: z.number().int().min(1).max(240).optional(),
});

/**
 * POST /api/meetings/start — real Butterbase AI Meetings bot join.
 *
 * Two-step gate mirroring `scripts/meeting-bot-ingest.ts`:
 *   1. confirm=false (default) -> returns { needsConfirm: true, estimateUsd }
 *      and spends nothing.
 *   2. confirm=true -> actually spawns the bot.
 */
export async function POST(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  if (!meetingsEnabled()) {
    return NextResponse.json(
      { error: "Meeting bots not configured (BUTTERBASE_API_URL / BUTTERBASE_API_KEY missing)" },
      { status: 503 },
    );
  }

  let body;
  try {
    body = StartMeetingSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid request \u2014 meetingUrl must be a valid URL" }, { status: 400 });
  }

  const minutes = body.estimateMinutes ?? 30;

  try {
    const estimateUsd = await estimateMeetingCost(minutes);

    if (!body.confirm) {
      return NextResponse.json({ needsConfirm: true, estimateUsd, minutes });
    }

    const bot = await startMeetingBot(body.meetingUrl);
    return NextResponse.json({ bot });
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? "meeting bot request failed" }, { status: 502 });
  }
}
