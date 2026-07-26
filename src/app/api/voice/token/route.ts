import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getConfig } from "@/config";

export const runtime = "nodejs";

/**
 * POST /api/voice/token — mints a short-lived Deepgram key (D9).
 * The real DEEPGRAM_API_KEY NEVER reaches the client.
 * Expert-role only. TTL ≤ 10 min.
 */
export async function POST(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (session.role !== "expert") {
    return NextResponse.json({ error: "forbidden — expert only" }, { status: 403 });
  }

  const config = getConfig();
  const apiKey = config.deepgram.apiKey;

  try {
    // Deepgram REST: create a short-lived client key
    // https://developers.deepgram.com/docs/create-a-client-key
    const res = await fetch("https://api.deepgram.com/v1/manage/projects", {
      method: "GET",
      headers: { Authorization: `Token ${apiKey}` },
    });

    if (!res.ok) {
      return NextResponse.json({ error: "voice unavailable" }, { status: 503 });
    }

    const projects = await res.json() as Array<{ project_id: string }>;
    if (!projects || projects.length === 0) {
      return NextResponse.json({ error: "voice unavailable" }, { status: 503 });
    }

    const projectId = projects[0].project_id;
    const ttlMinutes = 10;
    const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();

    // Create a scoped client key with TTL
    const keyRes = await fetch(`https://api.deepgram.com/v1/manage/projects/${projectId}/keys`, {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: `baton-client-${Date.now()}`,
        scopes: ["use"],
        time_to_live: ttlMinutes,
      }),
    });

    if (!keyRes.ok) {
      return NextResponse.json({ error: "voice unavailable" }, { status: 503 });
    }

    const keyData = await keyRes.json() as { key: string };
    return NextResponse.json({ token: keyData.key, expiresAt });
  } catch {
    return NextResponse.json({ error: "voice unavailable" }, { status: 503 });
  }
}
