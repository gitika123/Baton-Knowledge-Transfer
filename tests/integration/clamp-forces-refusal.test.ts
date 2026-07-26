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
import { computeConfidence } from "@/lib/ask/confidence";

async function seedClampWorld() {
  await wipeGraph();
  await bootstrapSchema();
  await writeQuery("MERGE (p:Project { id: 'video-delivery', name: 'Video Delivery' })");
  await writeQuery("MERGE (s:System { id: 'system-relay', name: 'Relay' })");
  await writeQuery("MERGE (d:Document { id: 'doc-1', filename: 'doc1.md', title: 'Doc 1' })");

  // Create a fact with a very different embedding (low similarity to most questions)
  const emb = await embedOne("The quick brown fox jumps over the lazy dog");
  await createFact({
    factId: "fact-unrelated",
    text: "The quick brown fox jumps over the lazy dog",
    concerns: [{ label: "System", id: "system-relay" }],
    extractedFrom: { docId: "doc-1" },
    embedding: emb,
  });
}

describe("clamp forces refusal (formula clamp integration)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    await seedClampWorld();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("answerable=true but similarities are floor-low → confidence < τ → refused", () => {
    // Simulate: LLM says answerable=true with high grounding, but similarities are very low
    const result = computeConfidence({
      maxSim: 0.3,
      meanTop3Sim: 0.25,
      groundingScore: 0.9,
      answerable: true,
    });
    // 0.45*0.3 + 0.25*0.25 + 0.30*0.9 = 0.135 + 0.0625 + 0.27 = 0.4675
    // 0.4675 < 0.70 (τ) → refused
    expect(result.confidence).toBeLessThan(0.70);
    expect(result.band).toBe("refused");
  });

  it("answerable=false clamps to τ−0.05 even with high similarities", () => {
    const result = computeConfidence({
      maxSim: 0.95,
      meanTop3Sim: 0.90,
      groundingScore: 0.0, // LLM says not answerable
      answerable: false,
    });
    // raw = 0.45*0.95 + 0.25*0.90 + 0.30*0.0 = 0.4275 + 0.225 + 0 = 0.6525
    // clamp to min(0.6525, 0.70-0.05) = min(0.6525, 0.65) = 0.65
    expect(result.confidence).toBeCloseTo(0.65, 5);
    expect(result.band).toBe("refused");
  });

  it("answerable=true with high similarities and high grounding → not refused", () => {
    const result = computeConfidence({
      maxSim: 0.9,
      meanTop3Sim: 0.85,
      groundingScore: 0.9,
      answerable: true,
    });
    // 0.45*0.9 + 0.25*0.85 + 0.30*0.9 = 0.405 + 0.2125 + 0.27 = 0.8875 → high
    expect(result.confidence).toBeGreaterThan(0.70);
    expect(result.band).not.toBe("refused");
  });
});
