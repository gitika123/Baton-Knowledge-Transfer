import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
  writeQuery,
  createFact,
} from "@/lib/graph";
import { embedOne, _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";
import { POST } from "@/app/api/ask/route";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { z } from "zod";

const FinalFrameSchema = z.object({
  type: z.literal("final"),
  answer: z.string().nullable(),
  confidence: z.number(),
  confidenceBand: z.enum(["high", "medium", "refused"]),
  components: z.object({
    maxSim: z.number(),
    meanTop3Sim: z.number(),
    groundingScore: z.number(),
    maxSimWeighted: z.number(),
    meanTop3Weighted: z.number(),
    groundingWeighted: z.number(),
  }),
  citations: z.array(
    z.object({
      factId: z.string(),
      factText: z.string(),
      verbatimQuote: z.string(),
      author: z.object({
        name: z.string(),
        avatarUrl: z.string().nullable(),
        status: z.string().nullable(),
      }).nullable(),
      source: z.object({
        kind: z.string(),
        title: z.string().nullable(),
        heldAt: z.string().nullable(),
        uploadedAt: z.string().nullable(),
      }).nullable(),
    }),
  ),
  questionId: z.string(),
});

async function seedSimpleWorld() {
  await wipeGraph();
  await bootstrapSchema();
  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', title: 'Doc 1' })");

  const emb = await embedOne("Relay is the multi-CDN routing layer for Marquee");
  await createFact({
    factId: "fact-1",
    text: "Relay is the multi-CDN routing layer for Marquee",
    concerns: [{ label: "System", id: "system-relay" }],
    extractedFrom: { docId: "doc-1" },
    embedding: emb,
  });
}

describe("ask streaming (two-phase response)", () => {
  let adminToken: string;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    await seedSimpleWorld();
    adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("response is two-phase: prose chunks then exactly one valid JSON final frame", async () => {
    const req = new NextRequest("http://localhost/api/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: `${SESSION_COOKIE}=${adminToken}`,
      },
      body: JSON.stringify({ text: "What is Relay?" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const tokenEvents: any[] = [];
    let finalFrameCount = 0;
    let finalFrame: any = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const event = JSON.parse(line.slice(6));
          if (event.type === "token") {
            tokenEvents.push(event);
          } else if (event.type === "final") {
            finalFrameCount++;
            finalFrame = event;
          }
        }
      }
    }

    // At least the final frame should be present
    expect(finalFrameCount).toBe(1);
    // If answerable, there should be token events
    if (finalFrame.answer) {
      expect(tokenEvents.length).toBeGreaterThanOrEqual(1);
    }
    // Final frame validates against D7.5 schema
    const parsed = FinalFrameSchema.safeParse(finalFrame);
    expect(parsed.success).toBe(true);
  });

  it("unauthorized request → 401", async () => {
    const req = new NextRequest("http://localhost/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "test" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("invalid request body → 400", async () => {
    const req = new NextRequest("http://localhost/api/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: `${SESSION_COOKIE}=${adminToken}`,
      },
      body: JSON.stringify({}),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });
});
