import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { POST as ttsRoute } from "@/app/api/voice/tts/route";
import { _resetConfigCache } from "@/config";

function makeRequest(token: string, body: any): NextRequest {
  return new NextRequest("http://localhost/api/voice/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `${SESSION_COOKIE}=${token}` },
    body: JSON.stringify(body),
  });
}

describe("voice TTS proxy (D9)", () => {
  let expertToken: string;
  let receiverToken: string;
  let originalFetch: typeof globalThis.fetch;

  beforeAll(async () => {
    _resetConfigCache();
    expertToken = await signSession({ userId: "marcus", role: "expert", email: "marcus@marquee.demo" });
    receiverToken = await signSession({ userId: "jamie", role: "receiver", email: "jamie@marquee.demo" });
    originalFetch = globalThis.fetch;
  }, 15000);

  afterAll(() => {
    globalThis.fetch = originalFetch;
  }, 15000);

  it("mocked Deepgram → /api/voice/tts streams audio bytes through", async () => {
    // Mock Deepgram to return fake audio bytes
    const fakeAudio = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00]); // MP3 header bytes
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => fakeAudio.buffer,
    }) as any;

    const req = makeRequest(expertToken, { text: "Hello Marcus, tell me about Relay." });
    const res = await ttsRoute(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/mpeg");
    const buffer = await res.arrayBuffer();
    expect(buffer.byteLength).toBeGreaterThan(0);
  }, 15000);

  it("Deepgram 500 → clean 502, no key leak in error body", async () => {
    // Mock Deepgram to return 500
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: "internal error with key abc123" }),
    }) as any;

    const req = makeRequest(expertToken, { text: "test" });
    const res = await ttsRoute(req);
    expect(res.status).toBe(502);
    const text = await res.text();
    // No key leak
    expect(text).not.toContain("abc123");
    expect(text).not.toContain("DEEPGRAM");
    expect(text).toContain("tts upstream error");
  }, 15000);

  it("receiver role → 403", async () => {
    const req = makeRequest(receiverToken, { text: "test" });
    const res = await ttsRoute(req);
    expect(res.status).toBe(403);
  }, 15000);

  it("invalid request (empty text) → 400", async () => {
    const req = makeRequest(expertToken, { text: "" });
    const res = await ttsRoute(req);
    expect(res.status).toBe(400);
  }, 15000);

  it("unauthenticated → 401", async () => {
    const req = new NextRequest("http://localhost/api/voice/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "test" }),
    });
    const res = await ttsRoute(req);
    expect(res.status).toBe(401);
  }, 15000);
});
