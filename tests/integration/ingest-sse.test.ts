import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { wipeGraph, closeDriver, bootstrapSchema, readQuery } from "@/lib/graph";
import { ingestDocument, type ProgressEvent } from "@/lib/ingest/pipeline";
import { installFakeFixtures, _resetLlmClient } from "@/lib/llm";
import { _resetEmbedder } from "@/lib/embed";
import { _resetConfigCache } from "@/config";

const SIMPLE_DOC = `# Test Doc

## Section One

Relay is the multi-CDN routing layer. Marcus Webb owns Relay.

## Section Two

Showrunner provisions encoder fleets in two regions.
`;

function goodFixtures() {
  return {
    extract: [
      JSON.stringify({
        facts: [
          {
            text: "Relay is the multi-CDN routing layer",
            verbatimQuote: "Relay is the multi-CDN routing layer",
            confidence: 0.95,
            concerns: [{ name: "Relay", kind: "System" }],
          },
        ],
        entities: [{ name: "Relay", kind: "System" }],
        relations: [],
        contradictions: [],
      }),
      JSON.stringify({
        facts: [
          {
            text: "Showrunner provisions encoder fleets in two regions",
            verbatimQuote: "Showrunner provisions encoder fleets in two regions",
            confidence: 0.9,
            concerns: [{ name: "Showrunner", kind: "System" }],
          },
        ],
        entities: [{ name: "Showrunner", kind: "System" }],
        relations: [],
        contradictions: [],
      }),
    ],
  };
}

describe("ingest SSE events (fake LLM + real Neo4j)", () => {
  beforeAll(async () => {
    _resetConfigCache();
    _resetEmbedder();
    _resetLlmClient();
    await wipeGraph();
    await bootstrapSchema();
  }, 60000);

  afterAll(async () => {
    await closeDriver();
  }, 15000);

  it("SSE stream contains ordered stage events persist → chunk → extract → upsert", async () => {
    installFakeFixtures(goodFixtures());
    const events: ProgressEvent[] = [];
    const result = await ingestDocument(SIMPLE_DOC, "test.md", "video-delivery", (e) => events.push(e));

    expect(result.status).toBe("done");
    const stages = events.map((e) => e.stage);
    expect(stages).toContain("persist");
    expect(stages).toContain("chunk");
    expect(stages).toContain("extract");
    expect(stages).toContain("upsert");
    expect(stages).toContain("done");

    // Verify ordering: persist before chunk, chunk before extract, extract before upsert
    const persistIdx = stages.indexOf("persist");
    const chunkIdx = stages.indexOf("chunk");
    const extractIdx = stages.indexOf("extract");
    const upsertIdx = stages.indexOf("upsert");
    expect(persistIdx).toBeLessThan(chunkIdx);
    expect(chunkIdx).toBeLessThan(extractIdx);
    expect(extractIdx).toBeLessThan(upsertIdx);
  }, 120000);

  it("counts increase monotonically through upsert events", async () => {
    installFakeFixtures(goodFixtures());
    const events: ProgressEvent[] = [];
    await ingestDocument(SIMPLE_DOC + "\n<!-- v2 -->", "test-v2.md", "video-delivery", (e) => events.push(e));

    const upsertEvents = events.filter((e) => e.stage === "upsert" && e.counts?.facts !== undefined);
    if (upsertEvents.length >= 2) {
      for (let i = 1; i < upsertEvents.length; i++) {
        const prev = upsertEvents[i - 1].counts?.facts ?? 0;
        const curr = upsertEvents[i].counts?.facts ?? 0;
        expect(curr).toBeGreaterThanOrEqual(prev);
      }
    }
  }, 120000);

  it("failed-chunk fixture (extractJson throws twice) → warning event + document still done", async () => {
    // Provide fixtures that will fail parsing (invalid JSON, and repair also invalid)
    installFakeFixtures({
      extract: ["{invalid json", "also invalid{"],
    });
    const events: ProgressEvent[] = [];
    const result = await ingestDocument(
      "# Fail Test\n\n## Section\n\nSome content here.\n",
      "fail-test.md",
      "video-delivery",
      (e) => events.push(e),
    );

    expect(result.status).toBe("done");
    expect(events.some((e) => e.stage === "warning")).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
  }, 120000);
});
