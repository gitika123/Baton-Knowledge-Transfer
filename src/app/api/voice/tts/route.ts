import { NextRequest, NextResponse } from "next/server";
import { readSession } from "@/lib/auth/request";
import { getConfig } from "@/config";
import { z } from "zod";

export const runtime = "nodejs";

const TtsSchema = z.object({
  text: z.string().min(1).max(500),
});

/**
 * POST /api/voice/tts — proxies text → Deepgram Aura → audio stream (D9).
 * Expert-role only. Returns audio/mpeg bytes.
 * Deepgram failure → clean 502, no key leak in error body.
 */
export async function POST(req: NextRequest) {
  const session = await readSession(req as unknown as Request);
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (session.role !== "expert") {
    return NextResponse.json({ error: "forbidden — expert only" }, { status: 403 });
  }

  // If TTS is disabled via config, return 503
  const config = getConfig();
  if (!config.voice.ttsEnabled) {
    return NextResponse.json({ error: "tts disabled" }, { status: 503 });
  }

  let body;
  try {
    body = TtsSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  const apiKey = config.deepgram.apiKey;

  try {
    const res = await fetch("https://api.deepgram.com/v1/speak?model=aura-2-thalia-en", {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: body.text,
      }),
    });

    if (!res.ok) {
      // Clean 502, no key leak
      return NextResponse.json({ error: "tts upstream error" }, { status: 502 });
    }

    // Stream audio bytes through
    const audioBuffer = await res.arrayBuffer();
    return new NextResponse(audioBuffer, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(audioBuffer.byteLength),
      },
    });
  } catch {
    return NextResponse.json({ error: "tts upstream error" }, { status: 502 });
  }
}
