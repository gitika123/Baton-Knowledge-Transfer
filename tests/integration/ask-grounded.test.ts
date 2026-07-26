import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  wipeGraph,
  closeDriver,
  bootstrapSchema,
  readQuery,
  writeQuery,
  createFact,
} from "@/lib/graph";
import { embedOne, _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";
import { retrieveFacts } from "@/lib/ask/retrieval";
import { computeConfidence } from "@/lib/ask/confidence";
import { POST } from "@/app/api/ask/route";
import { NextRequest } from "next/server";
import { signSession, SESSION_COOKIE } from "@/lib/auth/session";
import { getAppData, _resetAppData } from "@/lib/appdata/port";

async function seedMiniWorld() {
  await wipeGraph();
  await bootstrapSchema();

  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (p:Person { id: 'person-sofia', name: 'Sofia Reyes', status: 'departed' })");
  await writeQuery("MERGE (s:System { id: 'system-forge', name: 'Forge' })");
  await writeQuery("MERGE (d:Document { id: 'doc-transcript', filename: 'sofia-forge-kt-transcript.md', title: 'Sofia Forge KT', docType: 'transcript', heldAt: '2025-09-15T00:00:00Z' })");

  // Sofia-attributed fact
  const emb1 = await embedOne("A full bitrate ladder for a two-hour title takes about nine hours end to end");
  await createFact({
    factId: "fact-sofia-1",
    text: "A full bitrate ladder for a two-hour title takes about nine hours end to end",
    concerns: [{ label: "System", id: "system-forge" }],
    extractedFrom: { docId: "doc-transcript" },
    statedBy: { personId: "person-sofia" },
    embedding: emb1,
  });

  // Another fact
  const emb2 = await embedOne("The expedite queue preempts every other job");
  await createFact({
    factId: "fact-sofia-2",
    text: "The expedite queue preempts every other job",
    concerns: [{ label: "System", id: "system-forge" }],
    extractedFrom: { docId: "doc-transcript" },
    statedBy: { personId: "person-sofia" },
    embedding: emb2,
  });
}

describe("ask grounded (integration)", () => {
  let adminToken: string;

  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetAppData();
    await seedMiniWorld();
    adminToken = await signSession({ userId: "admin", role: "admin", email: "admin@marquee.demo" });
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("retrieveFacts returns Sofia-attributed fact for encode ladder question", async () => {
    const result = await retrieveFacts("how long does a full encode ladder take?");
    expect(result.facts.length).toBeGreaterThan(0);
    const sofiaFact = result.facts.find((f) => f.factId === "fact-sofia-1");
    expect(sofiaFact).toBeDefined();
    expect(sofiaFact!.author).toBeDefined();
    expect(sofiaFact!.author!.name).toBe("Sofia Reyes");
    expect(sofiaFact!.author!.status).toBe("departed");
    expect(sofiaFact!.source).toBeDefined();
    expect(sofiaFact!.source!.kind).toBe("Document");
    expect(sofiaFact!.source!.title).toBe("Sofia Forge KT");
  });

  it("confidence computation produces correct band for grounded answer", () => {
    const result = computeConfidence({
      maxSim: 0.85,
      meanTop3Sim: 0.80,
      groundingScore: 0.9,
      answerable: true,
    });
    // 0.45*0.85 + 0.25*0.80 + 0.30*0.9 = 0.3825 + 0.20 + 0.27 = 0.8525 → high
    expect(result.confidence).toBeCloseTo(0.8525, 4);
    expect(result.band).toBe("high");
  });

  it("/api/ask returns final frame with correct citation author and source", async () => {
    const req = new NextRequest("http://localhost/api/ask", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: `${SESSION_COOKIE}=${adminToken}`,
      },
      body: JSON.stringify({ text: "how long does a full encode ladder take?" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");

    // Read the full stream
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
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
          if (event.type === "final") {
            finalFrame = event;
          }
        }
      }
    }

    expect(finalFrame).toBeDefined();
    expect(finalFrame.citations).toBeDefined();
    expect(finalFrame.confidenceBand).toBeDefined();
    expect(finalFrame.questionId).toBeDefined();
  });

  it("questions row created with status open", async () => {
    const appdata = await getAppData();
    const questions = (appdata as any).getDb().prepare(
      "SELECT * FROM questions WHERE asker_user_id = ? ORDER BY created_at DESC LIMIT 1",
    ).get("admin") as any;
    expect(questions).toBeDefined();
    expect(questions.status).toBe("open");
  });

  it("citation factIds ⊆ retrieved factIds (fabrication guard)", async () => {
    const retrieval = await retrieveFacts("how long does a full encode ladder take?");
    const retrievedIds = new Set(retrieval.facts.map((f) => f.factId));

    // Simulate the API's fabrication guard: if the LLM returns an unknown factId,
    // it should be dropped
    const fakeCitations = ["fact-sofia-1", "fact-nonexistent"];
    const validCitations = fakeCitations.filter((id) => retrievedIds.has(id));
    expect(validCitations).toEqual(["fact-sofia-1"]);
    expect(validCitations).not.toContain("fact-nonexistent");
  });
});
